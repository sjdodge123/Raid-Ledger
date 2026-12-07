/**
 * ROK-2415 — the pure pick for the boot carry-over: which legacy
 * `stream-announcements` binding becomes the Stream Announcements Channel.
 */

/** One legacy binding row, as the carry-over reads it. */
export type CarryOverRow = {
  channelId: string;
  channelType: string;
  gameId: number | null;
  recurrenceGroupId: string | null;
  lifecycleState: string;
};

/**
 * Given rows oldest-first, the channel of the first row the old announcer
 * would have posted in (text, no game, no series, active), else null.
 */
export function pickCarryOverChannel(rows: CarryOverRow[]): string | null {
  const hit = rows.find(
    (r) =>
      r.channelType === 'text' &&
      r.gameId === null &&
      r.recurrenceGroupId === null &&
      r.lifecycleState === 'active',
  );
  return hit?.channelId ?? null;
}
