import { Logger } from '@nestjs/common';
import {
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type StringSelectMenuInteraction,
  type MessageComponentInteraction,
} from 'discord.js';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../drizzle/schema';
import { SignupsService } from '../../events/signups.service';
import { CharactersService } from '../../characters/characters.service';
import { PugsService } from '../../events/pugs.service';
import { createDmEmbed, type DmEmbed } from '../embeds/embed-chrome.helpers';
import { NOTIFICATION_EMBED_AUTHORS } from '../../notifications/notification-embed.helpers';
import {
  escapeDmName,
  neutraliseMaskedLinks,
} from '../../notifications/notification-embed.discord-text';
import type { CharacterDto } from '@raid-ledger/contract';
import { errorMessage } from '../../common/error-format.helpers';
import {
  ACCOUNT_BLOCKED_REPLY,
  resolveDiscordAccount,
} from '../../users/discord-account-status.helpers';

/** Dependencies shared across pug invite handler functions. */
export interface PugInviteDeps {
  db: PostgresJsDatabase<typeof schema>;
  charactersService: CharactersService;
  signupsService: SignupsService;
  pugsService: PugsService;
  logger: Logger;
}

/** Safely defer an interaction update, returning false on failure. */
export async function safeDeferUpdate(
  interaction: MessageComponentInteraction,
  logger: Logger,
): Promise<boolean> {
  if (interaction.replied || interaction.deferred) return true;
  try {
    await interaction.deferUpdate();
    return true;
  } catch (error) {
    logger.warn(
      `Failed to defer update for interaction ${interaction.id}: ${errorMessage(error)}`,
    );
    return false;
  }
}

/** Safely defer a reply, returning false on failure. */
export async function safeDeferReply(
  interaction: MessageComponentInteraction,
  logger: Logger,
  ephemeral = true,
): Promise<boolean> {
  if (interaction.replied || interaction.deferred) return true;
  try {
    await interaction.deferReply({ ephemeral });
    return true;
  } catch (error) {
    logger.warn(
      `Failed to defer reply for interaction ${interaction.id}: ${errorMessage(error)}`,
    );
    return false;
  }
}

/** Build an accepted embed for DM editing. */
export function buildAcceptedEmbed(description: string): DmEmbed {
  return createDmEmbed({
    state: 'live',
    authorLine: NOTIFICATION_EMBED_AUTHORS.PUG_INVITE_ACCEPTED,
  })
    .setTitle('Invite Accepted!')
    .setDescription(description);
}

/** Build a declined embed for DM editing. */
export function buildDeclinedEmbed(): DmEmbed {
  return createDmEmbed({
    state: 'cancelled',
    authorLine: NOTIFICATION_EMBED_AUTHORS.PUG_INVITE_DECLINED,
  })
    .setTitle('Invite Declined')
    .setDescription('You declined the invite. No worries!');
}

/** Safely edit the original DM message with embed and no components. */
export async function safeEditDmEmbed(
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  embed: EmbedBuilder,
): Promise<void> {
  try {
    await interaction.message.edit({ embeds: [embed], components: [] });
  } catch {
    // DM edit may fail
  }
}

/** Reply with an error and catch expired interactions. */
export async function safeErrorReply(
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  content: string,
): Promise<void> {
  try {
    await interaction.editReply({ content });
  } catch {
    // Interaction may have expired
  }
}

/** Build character select menu options from a list of characters. */
export function buildCharacterOptions(
  characters: CharacterDto[],
): { label: string; value: string; description?: string; default?: boolean }[] {
  const mainChar = characters.find((c) => c.isMain);
  return characters.slice(0, 25).map((char) => {
    const parts: string[] = [];
    if (char.class) {
      parts.push(char.spec ? `${char.class} (${char.spec})` : char.class);
    }
    if (char.level) parts.push(`Level ${char.level}`);
    if (char.isMain) parts.push('\u2B50');
    const description = parts.join(' \u2014 ');
    return {
      label: char.name,
      value: `${char.id}`,
      ...(description ? { description } : {}),
      default: characters.length > 1 && mainChar?.id === char.id,
    };
  });
}

/** Build a role select menu row. */
export function buildRoleSelectRow(
  customId: string,
): ActionRowBuilder<StringSelectMenuBuilder> {
  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder('Select your role')
    .addOptions([
      { label: 'Tank', value: 'tank', emoji: '\uD83D\uDEE1\uFE0F' },
      { label: 'Healer', value: 'healer', emoji: '\uD83D\uDC9A' },
      { label: 'DPS', value: 'dps', emoji: '\u2694\uFE0F' },
    ]);
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    selectMenu,
  );
}

/** Build role select content text. */
export function buildRoleSelectContent(
  eventTitle: string,
  characterInfo?: { name: string; role: string | null },
): string {
  // ROK-2409: the character name and event title are user text.
  const title = neutraliseMaskedLinks(eventTitle);
  if (characterInfo) {
    const roleHint = characterInfo.role
      ? ` (current: ${escapeDmName(characterInfo.role)})`
      : '';
    return `Playing as **${escapeDmName(characterInfo.name)}**${roleHint} for **${title}** \u2014 select your role:`;
  }
  const clientUrl = process.env.CLIENT_URL ?? '';
  const nudge = clientUrl
    ? `\nTip: [Import a character](${clientUrl}/characters) to skip this step next time.`
    : '';
  return `Select your role for **${title}**:${nudge}`;
}

/** Capitalize the first letter of a role name. */
export function capitalizeRole(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** ROK-2298: `findPugActor` result when the clicker's account is blocked. */
export const PUG_ACTOR_BLOCKED = 'blocked';

/**
 * ROK-2298: the clicker's linked RL account, or null when unlinked. A banned
 * or deactivated account gets the blocked reply and `PUG_ACTOR_BLOCKED` —
 * never null, so it can't fall through to an unlinked/anonymous path (Q5).
 */
export async function findPugActor(
  deps: PugInviteDeps,
  interaction: {
    user: { id: string };
    editReply(options: { content: string; components: [] }): Promise<unknown>;
  },
): Promise<{ id: number } | null | typeof PUG_ACTOR_BLOCKED> {
  const account = await resolveDiscordAccount(deps.db, interaction.user.id);
  if (account.kind === 'unlinked') return null;
  if (account.kind === 'linked') return account.user;
  await interaction.editReply({
    content: ACCOUNT_BLOCKED_REPLY,
    components: [],
  });
  return PUG_ACTOR_BLOCKED;
}
