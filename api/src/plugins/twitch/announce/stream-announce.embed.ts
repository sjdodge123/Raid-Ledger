/**
 * ROK-2412 — the go-live embed (pure). Names the player by their Raid Ledger
 * display name, links the stream only through a server-built Twitch URL, and
 * carries no content and no mentions.
 */
import { EmbedBuilder, escapeMarkdown } from 'discord.js';
import { TWITCH_EMBED_COLOR } from '../../../discord-bot/discord-bot.constants';

export interface StreamAnnounceEmbedInput {
  /** Raid Ledger display name (falls back to the username). */
  authorName: string;
  login: string;
  /** Helix `user_name`. */
  displayName: string;
  title: string;
  gameName: string;
  startedAt: string;
}

const TWITCH_LOGIN = /^[a-zA-Z0-9_]{1,25}$/;
export const EMBED_TITLE_MAX = 256;
export const EMBED_AUTHOR_MAX = 256;
export const EMBED_FIELD_MAX = 1024;
export const NO_CATEGORY = 'No category';

/** `text` cut to `max` characters, ending in `…` when cut. */
export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** `https://www.twitch.tv/<login>` for a valid login, else null. */
export function twitchChannelUrl(login: string): string | null {
  return TWITCH_LOGIN.test(login) ? `https://www.twitch.tv/${login}` : null;
}

/** The embed posted in each `stream-announcements` channel. */
export function buildStreamAnnounceEmbed(
  input: StreamAnnounceEmbedInput,
): EmbedBuilder {
  const title = input.title.trim() || `${input.displayName} is live on Twitch`;
  const game = input.gameName.trim() || NO_CATEGORY;
  const embed = new EmbedBuilder()
    .setColor(TWITCH_EMBED_COLOR)
    .setAuthor({ name: truncate(input.authorName, EMBED_AUTHOR_MAX) })
    .setTitle(truncate(title, EMBED_TITLE_MAX))
    .setDescription(
      `**${escapeMarkdown(input.displayName)}** is live on Twitch`,
    )
    .addFields({ name: 'Game', value: truncate(game, EMBED_FIELD_MAX) });
  const url = twitchChannelUrl(input.login);
  if (url !== null) embed.setURL(url);
  const started = Date.parse(input.startedAt);
  if (Number.isFinite(started)) embed.setTimestamp(started);
  return embed;
}
