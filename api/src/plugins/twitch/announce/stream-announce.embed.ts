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
export const EMBED_DESCRIPTION_MAX = 4096;
export const NO_CATEGORY = 'No category';

/**
 * `text` cut to `max` characters, ending in `…` when cut. Cuts on code
 * points, so an emoji at the boundary never leaves a lone surrogate.
 */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const kept: string[] = [];
  let length = 0;
  for (const ch of text) {
    if (length + ch.length > max - 1) break;
    kept.push(ch);
    length += ch.length;
  }
  return `${kept.join('')}…`;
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
      truncate(
        `**${escapeMarkdown(input.displayName)}** is live on Twitch`,
        EMBED_DESCRIPTION_MAX,
      ),
    )
    .addFields({
      name: 'Game',
      value: truncate(
        escapeMarkdown(game, { maskedLink: true }),
        EMBED_FIELD_MAX,
      ),
    });
  const url = twitchChannelUrl(input.login);
  if (url !== null) embed.setURL(url);
  const started = Date.parse(input.startedAt);
  if (Number.isFinite(started)) embed.setTimestamp(started);
  return embed;
}
