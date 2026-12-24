/**
 * ROK-2390 R2/R4 — who a roster ping reaches (pure). Signed-up (bench rows
 * keep `signed_up`) and tentative signups, minus the author: real Discord ids
 * get the thread @mention, every Raid Ledger account gets the bell.
 */
import { linkedDiscordIds } from '../../../discord-bot/lfg-board/lfg-board-thread-members.helpers';
import { WRITABLE_SIGNUP_STATUSES } from '../event-discussion/event-discussion.queries';

/** One signup as far as pinging goes. */
export interface RosterPingRow {
  status: string;
  userId: number | null;
  /** `users.discord_id ?? event_signups.discord_user_id` (may be `local:`). */
  discordId: string | null;
}

/** Whoever typed `@event`: a Raid Ledger user, a Discord user, or both. */
export interface RosterPingAuthor {
  userId: number | null;
  discordId: string | null;
  name: string;
}

/** The ping's audience. `count` = distinct people reached either way. */
export interface RosterPingTargets {
  discordIds: string[];
  userIds: number[];
  count: number;
}

const ROSTER_STATUSES: ReadonlySet<string> = new Set(WRITABLE_SIGNUP_STATUSES);

/** True when a roster row is the author (by account or Discord id). */
export function isAuthor(
  row: RosterPingRow,
  author: RosterPingAuthor,
): boolean {
  if (author.userId !== null && row.userId === author.userId) return true;
  return author.discordId !== null && row.discordId === author.discordId;
}

/** The roster's Discord ids and user ids, author removed, deduped. */
export function rosterPingTargets(
  rows: readonly RosterPingRow[],
  author: RosterPingAuthor,
): RosterPingTargets {
  const others = rows.filter(
    (row) => ROSTER_STATUSES.has(row.status) && !isAuthor(row, author),
  );
  const discordIds = linkedDiscordIds(others);
  const userIds = [
    ...new Set(
      others.map((row) => row.userId).filter((id): id is number => id !== null),
    ),
  ];
  const anonymous = linkedDiscordIds(others.filter((r) => r.userId === null));
  return { discordIds, userIds, count: userIds.length + anonymous.length };
}
