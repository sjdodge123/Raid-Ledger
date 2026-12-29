/**
 * ROK-2272 S10 (R5) — pure half of the poll voter ping: a voter's first
 * committed vote on a poll pings them once into the poll's Discord post
 * (`🗳 <@id> voted`), which is what adds them to the post (Discord thread
 * rule). The once-key is per post scope + user, so a re-created post pings
 * each voter again on their next vote (plan A4).
 *
 * ROK-2295 lane C — the line lists the slots the voter holds (`yes` votes;
 * a `no` is a decline and is not listed) as Discord timestamps, and is
 * edited in place when they change. Its message id is kept in a Redis hash
 * per Discord post (field = user id), so a re-created post starts fresh.
 *
 * ROK-2466 — a line is only edited for an hour after it was posted. A later
 * change posts a new line that lists just what changed since the last one.
 */
import { SnowflakeUtil } from 'discord.js';
import { formatSlotTimestamp } from '../../../discord-bot/services/discord-embed-scheduling.helpers';

/** Same glyph as the poll embed's author line (U+1F5F3, no VS16). */
export const VOTER_PING_COPY = { emoji: '\u{1F5F3}', text: 'voted' } as const;

/** A claimed voter once-key outlives any poll by far. */
export const VOTER_ONCE_TTL_SECONDS = 30 * 24 * 3600;

/** Which post a ping lands in: a hub thread's post or a registry post. */
export type VoterPingScope =
  { hubThreadId: number } | { planningPostId: number };

/** Why a voter ping did or did not go out. */
export type VoterPingOutcome =
  | 'pinged'
  | 'cleared'
  | 'no-post'
  | 'closed-post'
  | 'pending'
  | 'unlinked'
  | 'offline'
  | 'already'
  | 'send-failed';

/** `hub:<threadId>` / `planning:<postId>` — disjoint by construction. */
export function voterScopeKey(scope: VoterPingScope): string {
  if ('hubThreadId' in scope) return `hub:${scope.hubThreadId}`;
  return `planning:${scope.planningPostId}`;
}

/** Redis key that lets exactly one vote ping `userId` into a post. */
export function voterOnceKey(scope: VoterPingScope, userId: number): string {
  return `hfd:voter:${voterScopeKey(scope)}:${userId}`;
}

/** A voted line lists at most this many slots, then `+N more`. */
export const VOTER_LINE_MAX_SLOTS = 8;

/**
 * The voted line, e.g. `🗳 <@123> voted: <t:1700000000:f>, <t:…:f> +1 more`
 * (`slots` = ISO times, ascending); none left ⇒ `… voted: no times right now`.
 */
export function voterLine(discordId: string, slots: readonly string[]): string {
  const head = `${VOTER_PING_COPY.emoji} <@${discordId}> ${VOTER_PING_COPY.text}:`;
  if (slots.length === 0) return `${head} no times right now`;
  return `${head} ${slotList(slots)}`;
}

/** Up to `VOTER_LINE_MAX_SLOTS` timestamps, then `+N more`. */
function slotList(slots: readonly string[]): string {
  const shown = slots.slice(0, VOTER_LINE_MAX_SLOTS).map(formatSlotTimestamp);
  const rest = slots.length - VOTER_LINE_MAX_SLOTS;
  const more = rest > 0 ? ` +${rest} more` : '';
  return `${shown.join(', ')}${more}`;
}

/**
 * ROK-2466 — a follow-up line: only what changed from `base` (the slots the
 * voter's previous line ended on), e.g. `… voted: added <t:…:f> · removed
 * <t:…:f>`. Changes undone within the hour ⇒ `… voted: no changes`.
 */
export function voterChangeLine(
  discordId: string,
  base: readonly string[],
  slots: readonly string[],
): string {
  const added = slots.filter((t) => !base.includes(t));
  const removed = base.filter((t) => !slots.includes(t));
  const parts = [
    ...(added.length > 0 ? [`added ${slotList(added)}`] : []),
    ...(removed.length > 0 ? [`removed ${slotList(removed)}`] : []),
  ];
  const what = parts.length > 0 ? parts.join(' \u00B7 ') : 'no changes';
  return `${VOTER_PING_COPY.emoji} <@${discordId}> ${VOTER_PING_COPY.text}: ${what}`;
}

/** Redis hash of one Discord post's voted lines (field = RL user id). */
export function voterLinesKey(discordThreadId: string): string {
  return `hfd:voter-lines:${discordThreadId}`;
}

/** One hash field: the line's message and the slots it currently shows. */
export interface StoredVoterLine {
  messageId: string;
  discordId: string;
  slots: string[];
  /** ROK-2466: epoch ms the message was posted (absent on older lines). */
  postedAt?: number;
  /** ROK-2466: set on a follow-up line — the slots it lists changes from. */
  base?: string[];
}

/** ROK-2466: how long after posting a line is still edited in place. */
export const VOTER_LINE_EDIT_WINDOW_MS = 3_600_000;

/** What a stored line's message should say now. */
export function storedLineText(line: StoredVoterLine): string {
  return line.base
    ? voterChangeLine(line.discordId, line.base, line.slots)
    : voterLine(line.discordId, line.slots);
}

/**
 * True once a line is more than an hour old, so a change needs a new
 * message. A line stored before ROK-2466 has no `postedAt`; its message id
 * (a Discord snowflake) carries the time.
 */
export function isLineSettled(line: StoredVoterLine, now: number): boolean {
  const postedAt = line.postedAt ?? snowflakeTime(line.messageId);
  return postedAt !== null && now - postedAt > VOTER_LINE_EDIT_WINDOW_MS;
}

function snowflakeTime(id: string): number | null {
  return /^\d{17,20}$/.test(id) ? SnowflakeUtil.timestampFrom(id) : null;
}

/** Redis key that lets one refresh post the line that follows `messageId`. */
export function nextLineKey(messageId: string): string {
  return `hfd:voter-line-next:${messageId}`;
}

const isStringList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((t) => typeof t === 'string');

function isStoredLine(v: unknown): v is StoredVoterLine {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.messageId === 'string' &&
    typeof o.discordId === 'string' &&
    isStringList(o.slots) &&
    (o.postedAt === undefined || typeof o.postedAt === 'number') &&
    (o.base === undefined || isStringList(o.base))
  );
}

/** A hash field's value, or null when it is not one we wrote. */
export function parseVoterLine(raw: string): StoredVoterLine | null {
  try {
    const v: unknown = JSON.parse(raw);
    return isStoredLine(v) ? v : null;
  } catch {
    return null;
  }
}

/** `HGETALL` of a post's hash ⇒ user id → stored line (bad fields skipped). */
export function storedVoterLines(
  hash: Record<string, string>,
): Map<number, StoredVoterLine> {
  const out = new Map<number, StoredVoterLine>();
  for (const [field, raw] of Object.entries(hash)) {
    const userId = Number(field);
    const line = parseVoterLine(raw);
    if (Number.isInteger(userId) && line) out.set(userId, line);
  }
  return out;
}

/** Same slots in the same order (both lists are read ascending). */
export function sameSlots(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

/** A real Discord snowflake; `local:` / `unlinked:` / null are not linked. */
export function linkedDiscordId(raw: string | null): string | null {
  return raw !== null && /^\d+$/.test(raw) ? raw : null;
}
