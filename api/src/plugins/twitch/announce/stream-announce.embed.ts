/**
 * ROK-2412 — the go-live embed (pure). Names the player by their Raid Ledger
 * display name, links the stream only through a server-built Twitch URL, and
 * carries no content and no mentions.
 */
import { escapeMarkdown } from 'discord.js';
import {
  createChannelEmbed,
  type ChannelEmbed,
} from '../../../discord-bot/embeds/embed-chrome.helpers';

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

/**
 * `text` with Discord timestamp markup (`<t:`) broken by a zero-width space.
 * The shared chrome refuses `<t:` in an author line (Discord shows it raw
 * there), and a player's display name must never make the announcement throw.
 */
export function neutraliseTimestampMarkup(text: string): string {
  return text.split('<t:').join('<\u200Bt:');
}

/** The author line: the display name, markup-safe, cut to Discord's cap. */
function streamAuthorLine(authorName: string): string {
  return truncate(neutraliseTimestampMarkup(authorName), EMBED_AUTHOR_MAX);
}

/** The title link (valid logins only) and the stream's start time. */
function applyStreamLink(
  embed: ChannelEmbed,
  input: StreamAnnounceEmbedInput,
): void {
  const url = twitchChannelUrl(input.login);
  if (url !== null) embed.setURL(url);
  const started = Date.parse(input.startedAt);
  if (Number.isFinite(started)) embed.setTimestamp(started);
}

/**
 * The embed posted in each `stream-announcements` channel. Colour, author
 * line and footer come from the shared chrome (ROK-1459/ROK-1477): the
 * `live` state, the player's display name, the community footer.
 */
export function buildStreamAnnounceEmbed(
  input: StreamAnnounceEmbedInput,
): ChannelEmbed {
  const title = input.title.trim() || `${input.displayName} is live on Twitch`;
  const game = input.gameName.trim() || NO_CATEGORY;
  const embed = createChannelEmbed({
    state: 'live',
    authorLine: streamAuthorLine(input.authorName),
    timestamp: false,
  });
  embed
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
  applyStreamLink(embed, input);
  return embed;
}
