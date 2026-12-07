/**
 * ROK-2412 — the go-live announcement opt-in write. Turning it ON needs a
 * verified Twitch link (`verified_at` AND `twitch_user_id` set); turning it
 * OFF is always allowed. The row is touched only when the write is allowed.
 */
import { and, eq, isNotNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import {
  TWITCH_LINK_NOT_FOUND,
  TWITCH_LINK_NOT_VERIFIED,
} from '@raid-ledger/contract';
import type * as schema from '../../../drizzle/schema';
import { userStreamLinks } from '../../../drizzle/schema';
import type { StreamLinkRow } from '../links/stream-links.helpers';

type OptInDb = PostgresJsDatabase<typeof schema>;

/** Why an opt-in write is refused. */
export type OptInRefusal =
  typeof TWITCH_LINK_NOT_FOUND | typeof TWITCH_LINK_NOT_VERIFIED;

/** The verification columns the decision reads. */
export interface OptInLinkState {
  verifiedAt: Date | null;
  twitchUserId: string | null;
}

/** Decision table: null = write allowed, else the refusal code. */
export function optInRefusal(
  link: OptInLinkState | null,
  announceOptIn: boolean,
): OptInRefusal | null {
  if (link === null) return TWITCH_LINK_NOT_FOUND;
  if (!announceOptIn) return null;
  const verified = link.verifiedAt !== null && link.twitchUserId !== null;
  return verified ? null : TWITCH_LINK_NOT_VERIFIED;
}

const twitchRowOf = (userId: number) =>
  and(
    eq(userStreamLinks.userId, userId),
    eq(userStreamLinks.platform, 'twitch'),
  );

/** The caller's Twitch row, still verified as the Twitch id that was read. */
const verifiedAs = (userId: number, twitchUserId: string) =>
  and(
    twitchRowOf(userId),
    isNotNull(userStreamLinks.verifiedAt),
    eq(userStreamLinks.twitchUserId, twitchUserId),
  );

async function readLinkState(
  db: OptInDb,
  userId: number,
): Promise<OptInLinkState | null> {
  const [row] = await db
    .select({
      verifiedAt: userStreamLinks.verifiedAt,
      twitchUserId: userStreamLinks.twitchUserId,
    })
    .from(userStreamLinks)
    .where(twitchRowOf(userId))
    .limit(1);
  return row ?? null;
}

/**
 * The UPDATE half of the opt-in. Turning it on re-checks verification in the
 * WHERE and pins the Twitch id that was read, so neither an Unlink nor a
 * re-verify to another channel racing this call can leave it on. An empty
 * result on the "on" path means the link changed under us.
 */
export async function writeTwitchAnnounceOptIn(
  db: OptInDb,
  userId: number,
  announceOptIn: boolean,
  readTwitchUserId: string | null,
): Promise<StreamLinkRow | OptInRefusal> {
  if (announceOptIn && readTwitchUserId === null) {
    return TWITCH_LINK_NOT_VERIFIED;
  }
  const where =
    announceOptIn && readTwitchUserId !== null
      ? verifiedAs(userId, readTwitchUserId)
      : twitchRowOf(userId);
  const [row] = await db
    .update(userStreamLinks)
    .set({ announceOptIn, updatedAt: new Date() })
    .where(where)
    .returning({
      handle: userStreamLinks.handle,
      verifiedAt: userStreamLinks.verifiedAt,
      announceOptIn: userStreamLinks.announceOptIn,
    });
  if (row === undefined) {
    return announceOptIn ? TWITCH_LINK_NOT_VERIFIED : TWITCH_LINK_NOT_FOUND;
  }
  return { ...row, platform: 'twitch' };
}

/** Set the caller's opt-in (read, decide, then the pinned UPDATE). */
export async function setTwitchAnnounceOptIn(
  db: OptInDb,
  userId: number,
  announceOptIn: boolean,
): Promise<StreamLinkRow | OptInRefusal> {
  const state = await readLinkState(db, userId);
  const refusal = optInRefusal(state, announceOptIn);
  if (refusal !== null) return refusal;
  return writeTwitchAnnounceOptIn(
    db,
    userId,
    announceOptIn,
    state?.twitchUserId ?? null,
  );
}
