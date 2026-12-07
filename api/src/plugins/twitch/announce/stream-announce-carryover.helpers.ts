/**
 * ROK-2415 — the pure pick for the boot carry-over: which legacy
 * `stream-announcements` binding becomes the Stream Announcements Channel.
 */

/** One legacy binding row, as the carry-over reads it. */
export type CarryOverRow = {
  guildId: string;
  channelId: string;
  channelType: string;
  gameId: number | null;
  recurrenceGroupId: string | null;
  lifecycleState: string;
};

/** A row the old announcer would have posted in. */
function qualifies(r: CarryOverRow): boolean {
  return (
    r.channelType === 'text' &&
    r.gameId === null &&
    r.recurrenceGroupId === null &&
    r.lifecycleState === 'active'
  );
}

/**
 * Given rows oldest-first, the channel of the first row the old announcer
 * would have posted in (text, no game, no series, active), else null.
 *
 * Qualifying rows from more than one guild (the bot moved servers) also give
 * null: the old announcer only read the connected guild's rows, and at boot
 * the guild is not known yet, so the carry-over never guesses across guilds —
 * the admin picks the channel again instead.
 */
export function pickCarryOverChannel(rows: CarryOverRow[]): string | null {
  const hits = rows.filter(qualifies);
  if (new Set(hits.map((r) => r.guildId)).size !== 1) return null;
  return hits[0]?.channelId ?? null;
}
