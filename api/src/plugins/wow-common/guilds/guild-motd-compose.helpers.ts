/**
 * ROK-2458 §1 — the pure "Message of the Day follows this week's events"
 * composer. Ruled template:
 * `{opener} Open spots this week (times {TZ}): {entry}, …{ +N more}. Sign up: {host}`
 * Output invariants: ≤ 255 UTF-16 units, no `|`, no control character, no
 * newline, no astral (emoji) character.
 */
import {
  MOTD_EVENTS_DEFAULT_OPENER,
  WOW_GUILD_MOTD_MAX,
  WOW_GUILD_MOTD_OPENER_MAX,
} from '@raid-ledger/contract';

export type OpenRole = 'tank' | 'healer' | 'dps';
/** Open roles in `tank, healer, dps` order, or `any` (generic / flex room). */
export type OpenRoles = readonly OpenRole[] | 'any';

/** One qualifying event (already filtered and sorted soonest first). */
export interface MotdEventInput {
  start: Date;
  title: string;
  roles: OpenRoles;
}

export interface ComposeMotdInput {
  opener: string;
  timeZone: string;
  /** `getTrustedClientUrl()` as stored, null when unconfigured (scheme and trailing `/` are stripped here). */
  host: string | null;
  events: readonly MotdEventInput[];
}

export const MOTD_EVENT_TITLE_MAX = 40;
export const MOTD_HOST_MAX = 60;
export const MOTD_WINDOW_DAYS = 7;

const ROLE_ORDER: readonly OpenRole[] = ['tank', 'healer', 'dps'];
const WOW_ESCAPES = /\|c[0-9a-fA-F]{8}|\|r|\|H[^|]*\|h|\|h|\|T[^|]*\|t/g;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g;
const ASTRAL = /[\u{10000}-\u{10FFFF}]/gu;
const LONE_SURROGATE = /[\uD800-\uDFFF]/g;

/** Escapes, `|`, control chars and emoji out; whitespace collapsed. */
function cleanText(raw: string): string {
  return raw
    .replace(WOW_ESCAPES, '')
    .replace(/\|/g, '')
    .replace(CONTROL_CHARS, ' ')
    .replace(ASTRAL, '')
    .replace(LONE_SURROGATE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** §1 Sanitising — an event title as it may appear in the MOTD. */
export function sanitiseMotdPart(raw: string): string {
  const clean = cleanText(raw);
  if (clean === '') return 'Event';
  if (clean.length <= MOTD_EVENT_TITLE_MAX) return clean;
  return `${clean.slice(0, MOTD_EVENT_TITLE_MAX - 3).trimEnd()}...`;
}

/** The opener is validated on save; cleaned again here so the invariants hold for any stored value. */
function safeOpener(raw: string): string {
  const clean = cleanText(raw).slice(0, WOW_GUILD_MOTD_OPENER_MAX).trim();
  return clean === '' ? MOTD_EVENTS_DEFAULT_OPENER : clean;
}

/** `https://raid.gamernight.net/` → `raid.gamernight.net`; too long or empty → null. */
export function motdHost(url: string | null): string | null {
  if (url === null) return null;
  const host = cleanText(url)
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (host === '' || host.length > MOTD_HOST_MAX) return null;
  return host;
}

function part(parts: Intl.DateTimeFormatPart[], type: string): string {
  return parts.find((p) => p.type === type)?.value ?? '';
}

/** `Tue 8pm`, `Thu 8:30pm`, `Sat 12am` — local wall time in `timeZone`. */
export function motdDayTime(start: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(start);
  const minute = part(parts, 'minute');
  const clock = minute === '00' ? '' : `:${minute}`;
  const period = part(parts, 'dayPeriod').toLowerCase();
  return `${part(parts, 'weekday')} ${part(parts, 'hour')}${clock}${period}`;
}

/** Short zone label at `at`: `EST`, `EDT`, `GMT+1`, `GMT+5:30`, `UTC`. */
export function timeZoneLabel(timeZone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'short',
  }).formatToParts(at);
  return part(parts, 'timeZoneName');
}

function rolesText(roles: OpenRoles): string {
  if (roles === 'any') return 'any role';
  return ROLE_ORDER.filter((r) => roles.includes(r)).join(', ');
}

function entryText(e: MotdEventInput, timeZone: string): string {
  const title = sanitiseMotdPart(e.title);
  return `${motdDayTime(e.start, timeZone)} ${title} (${rolesText(e.roles)})`;
}

function build(
  head: string,
  entries: string[],
  dropped: number,
  tail: string,
): string {
  const more = dropped > 0 ? ` +${dropped} more` : '';
  return `${head}${entries.join(', ')}${more}${tail}`;
}

/** Drop the farthest entry until the text fits; null when even one does not. */
function fitEntries(
  head: string,
  entries: string[],
  tail: string,
): string | null {
  for (let listed = entries.length; listed >= 1; listed--) {
    const text = build(
      head,
      entries.slice(0, listed),
      entries.length - listed,
      tail,
    );
    if (text.length <= WOW_GUILD_MOTD_MAX) return text;
  }
  return null;
}

/** §1 — the composed MOTD for the guild's qualifying events. */
export function composeGuildMotd(input: ComposeMotdInput): string {
  const opener = safeOpener(input.opener);
  const host = motdHost(input.host);
  const [first] = input.events;
  if (first === undefined) return host ? `${opener} Sign up: ${host}` : opener;
  const tz = timeZoneLabel(input.timeZone, first.start);
  const head = `${opener} Open spots this week (times ${tz}): `;
  const tail = host ? `. Sign up: ${host}` : '.';
  const entries = input.events.map((e) => entryText(e, input.timeZone));
  const text = fitEntries(head, entries, tail);
  if (text !== null) return text;
  if (process.env.NODE_ENV !== 'production') {
    throw new Error('composeGuildMotd: one entry does not fit in 255');
  }
  return opener;
}
