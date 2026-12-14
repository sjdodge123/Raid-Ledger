/**
 * ROK-2412 / ROK-2462 — the go-live card (pure). One post with two halves:
 * `▸ LIVE · Twitch` while the stream runs, `■ ENDED · Twitch · 3h 12m` once
 * it stops (Quick Play's vocabulary). Names the player by their Raid Ledger
 * display name, links the stream only through server-built Twitch URLs, and
 * carries no content and no mentions.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  escapeMarkdown,
} from 'discord.js';
import {
  createChannelEmbed,
  type ChannelEmbed,
} from '../../../discord-bot/embeds/embed-chrome.helpers';
import {
  ENDED_MARK,
  LIVE_MARK,
  MARK_SEP,
} from '../../../discord-bot/embeds/embed-live-marks';
import { absoluteEmbedImageUrl } from '../../../discord-bot/services/embed-thumbnail.helpers';
import { clockRangeBetween } from '../../../discord-bot/utils/clock-range';
import { formatDurationMs } from '../../../discord-bot/utils/format-duration';

export interface StreamAnnounceEmbedInput {
  /** Raid Ledger display name (falls back to the username). */
  authorName: string;
  login: string;
  /** Helix `user_name`. */
  displayName: string;
  title: string;
  gameName: string;
  /** When the session began; kept across a restart that reuses the post. */
  startedAt: string;
  /** Helix id of the current broadcast: the preview image's cache key. */
  streamId: string;
  /** The member's avatar, absolute http(s), or null. */
  avatarUrl: string | null;
  /** The library game's cover when the category matches one, or null. */
  coverUrl: string | null;
}

/** Which half of the card: live, or ended (`endedAt` null = time unknown). */
export type StreamAnnounceState =
  { kind: 'live' } | { kind: 'ended'; endedAt: string | null };

/** Community chrome: the footer's name and the zone of its clock times. */
export interface StreamAnnounceChrome {
  communityName?: string | null;
  timezone?: string | null;
}

const TWITCH_LOGIN = /^[a-zA-Z0-9_]{1,25}$/;
export const EMBED_TITLE_MAX = 256;
/** Raw caps applied before escaping, so a cut never splits an escape. */
export const SENTENCE_NAME_MAX = 100;
export const SENTENCE_GAME_MAX = 200;
export const WATCH_LABEL = 'Watch on Twitch ↗';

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
 * Twitch's live preview of `login`, server-built. `streamId` only makes the
 * URL new per broadcast: Discord caches an image by its URL.
 */
export function twitchPreviewUrl(
  login: string,
  streamId: string,
): string | null {
  if (!TWITCH_LOGIN.test(login)) return null;
  const file = `live_user_${login.toLowerCase()}-640x360.jpg`;
  const key = encodeURIComponent(streamId);
  return `https://static-cdn.jtvnw.net/previews-ttv/${file}?v=${key}`;
}

/**
 * `text` with Discord timestamp markup (`<t:`) broken by a zero-width space,
 * so a player's name can never render as a time.
 */
export function neutraliseTimestampMarkup(text: string): string {
  return text.split('<t:').join('<​t:');
}

/** A name or game safe inside the bold part of the sentence. */
function inSentence(text: string, max: number): string {
  const cut = truncate(text.trim(), max);
  return neutraliseTimestampMarkup(escapeMarkdown(cut, { maskedLink: true }));
}

/** `**Al** is streaming **WoW**` / `**Al** was live on Twitch`. */
function sentence(input: StreamAnnounceEmbedInput, live: boolean): string {
  const who = `**${inSentence(input.authorName, SENTENCE_NAME_MAX)}**`;
  const verb = live ? 'is' : 'was';
  if (input.gameName.trim() === '') return `${who} ${verb} live on Twitch`;
  const game = inSentence(input.gameName, SENTENCE_GAME_MAX);
  return `${who} ${verb} streaming **${game}**`;
}

/** Epoch ms of an ISO time, or null when it does not parse. */
function epoch(iso: string | null): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** `▸ LIVE · Twitch` / `■ ENDED · Twitch · 3h 12m` (no span when unknown). */
function authorLine(
  startedMs: number | null,
  state: StreamAnnounceState,
): string {
  if (state.kind === 'live') return `${LIVE_MARK} LIVE ${MARK_SEP} Twitch`;
  const endedMs = epoch(state.endedAt);
  const base = `${ENDED_MARK} ENDED ${MARK_SEP} Twitch`;
  if (startedMs === null || endedMs === null) return base;
  return `${base} ${MARK_SEP} ${formatDurationMs(endedMs - startedMs)}`;
}

/** `started` while live; the session window (or `ended`) afterwards. */
function footerLabel(
  input: StreamAnnounceEmbedInput,
  state: StreamAnnounceState,
  timezone: string | null | undefined,
): string {
  if (state.kind === 'live') return 'started';
  if (epoch(input.startedAt) === null || epoch(state.endedAt) === null) {
    return 'ended';
  }
  return clockRangeBetween(input.startedAt, state.endedAt ?? '', timezone);
}

/** Title link, start time, cover thumbnail, and the preview while live. */
function applyLinksAndImages(
  embed: ChannelEmbed,
  input: StreamAnnounceEmbedInput,
  live: boolean,
): void {
  const url = twitchChannelUrl(input.login);
  if (url !== null) embed.setURL(url);
  const started = epoch(input.startedAt);
  if (started !== null) embed.setTimestamp(started);
  const cover = absoluteEmbedImageUrl(input.coverUrl);
  if (cover !== null) embed.setThumbnail(cover);
  const preview = live ? twitchPreviewUrl(input.login, input.streamId) : null;
  if (preview !== null) embed.setImage(preview);
}

/**
 * The card posted in the Stream Announcements Channel. Colour, author line
 * and footer come from the shared chrome (ROK-1459): emerald `live`, slate
 * `done`. The ended half has no preview: the stream is over.
 */
export function buildStreamAnnounceEmbed(
  input: StreamAnnounceEmbedInput,
  state: StreamAnnounceState = { kind: 'live' },
  chrome: StreamAnnounceChrome = {},
): ChannelEmbed {
  const live = state.kind === 'live';
  const icon = absoluteEmbedImageUrl(input.avatarUrl);
  const embed = createChannelEmbed({
    state: live ? 'live' : 'done',
    communityName: chrome.communityName ?? null,
    authorLine: authorLine(epoch(input.startedAt), state),
    ...(icon === null ? {} : { authorIconUrl: icon }),
    footerLabel: footerLabel(input, state, chrome.timezone),
    timestamp: false,
  });
  const title = input.title.trim() || `${input.displayName} on Twitch`;
  embed
    .setTitle(truncate(title, EMBED_TITLE_MAX))
    .setDescription(sentence(input, live));
  applyLinksAndImages(embed, input, live);
  return embed;
}

/** The `Watch on Twitch ↗` link row of a live card; null for a bad login. */
export function buildStreamWatchRow(
  login: string,
): ActionRowBuilder<ButtonBuilder> | null {
  const url = twitchChannelUrl(login);
  if (url === null) return null;
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel(WATCH_LABEL)
      .setStyle(ButtonStyle.Link)
      .setURL(url),
  );
}
