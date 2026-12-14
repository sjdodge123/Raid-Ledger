/**
 * ROK-2460 §2a — reads behind `GET /companion/v1/ledgerlink-inbox` (no access
 * logic). One select for a list of hub ids: identity from `guilds`, the hub
 * MOTD + its stamp, the ROK-2458 switch and the game's last MOTD report from
 * `guild_profiles`. Stamps reuse ROK-2136/2137's `utcText` + `acked` helpers.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import type { UserRole } from '@raid-ledger/contract';
import { acked } from '../guilds/guild-ingame-game-text.queries';
import { utcText, type Db } from '../guilds/guild-ingame-text.queries';
import type { InboxCandidateRow } from './ledgerlink-inbox.helpers';

const { guilds, guildProfiles: profiles, users } = schema;

/** The device owner's role; null when the user is gone. */
export async function findUserRole(
  db: Db,
  userId: number,
): Promise<UserRole | null> {
  const [row] = await db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId));
  return row?.role ?? null;
}

/** Identity, hub MOTD + stamp, switch, and the game's last MOTD report. */
const CANDIDATE_COLUMNS = {
  id: guilds.id,
  region: guilds.region,
  name: guilds.name,
  sourceName: guilds.sourceName,
  nameKey: guilds.nameKey,
  rawRealm: guilds.rawRealm,
  motd: profiles.ingameMotd,
  motdUpdatedAt: utcText(profiles.ingameMotdUpdatedAt),
  followsEvents: sql<boolean>`coalesce(${profiles.motdFollowsEvents}, false)`,
  gameMotd: profiles.gameMotd,
  gameReportedAt: utcText(profiles.gameMotdReportedAt),
  gameAcked: acked(
    profiles.gameMotdReportedAt,
    profiles.gameMotdAcknowledgedAt,
  ),
};

/** `wow_guild` hubs among `ids` that have a profile row, with their MOTD state. */
export async function findInboxCandidates(
  db: Db,
  ids: readonly number[],
): Promise<InboxCandidateRow[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select(CANDIDATE_COLUMNS)
    .from(guilds)
    .innerJoin(profiles, eq(profiles.guildId, guilds.id))
    .where(and(inArray(guilds.id, [...ids]), eq(guilds.kind, 'wow_guild')));
  return rows.map(({ gameMotd, gameReportedAt, gameAcked, ...rest }) => ({
    ...rest,
    report: {
      text: gameMotd,
      reportedAt: gameReportedAt,
      reportedBy: null,
      acked: gameAcked,
    },
  }));
}
