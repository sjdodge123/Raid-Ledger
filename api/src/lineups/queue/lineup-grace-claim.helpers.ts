/**
 * ROK-2454 (TECH-DEBT 4736) — a failed grace worker releases the claim it
 * judged on, and only that one. The old release cleared `pending_advance_at`
 * by lineup id alone, so a worker failing on a stale claim A could clear (and
 * cancel the job of) a newer claim B made in the same instant; early advance
 * then waited for the next mutation to re-claim.
 *
 * Batch P (TECH-DEBT 2026-12-11): a held claim is released WITHOUT a job
 * cancel. A claim is only made on a NULL row (`claimGraceWindow`), and
 * `scheduleGraceAdvance` replaces any pending job, so the claim paths queue
 * one job for A — the one running this worker. One duplicate can exist: boot
 * rehydrate may run while A's overdue job is already ACTIVE and park a second
 * job for A on the `-r` id. It is harmless — it either runs against a NULL
 * row (the processor returns early) or is removed when a newer claim B
 * schedules (`freeTransitionJobId` frees both ids). The running job is ACTIVE,
 * so the by-lineup cancel could never remove it; what it could remove was the
 * `-r` twin a newer claim B gets when A's job is still running. A claim
 * cleared by id and re-made between the compare SELECT and the cancel
 * therefore lost its job. The clear is
 * compare-and-clear, so B's row is safe too.
 */
import { and, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../drizzle/schema';
import type { LineupPhaseQueueService } from './lineup-phase.queue';

type Db = PostgresJsDatabase<typeof schema>;
type GraceQueue = Pick<LineupPhaseQueueService, 'cancelGraceAdvance'>;

const lineups = schema.communityLineups;

/** Clear `pending_advance_at` by id alone (no claim was captured). */
async function clearAnyClaim(
  db: Db,
  queue: GraceQueue,
  lineupId: number,
): Promise<void> {
  await queue.cancelGraceAdvance(lineupId);
  await db
    .update(lineups)
    .set({ pendingAdvanceAt: null, updatedAt: new Date() })
    .where(eq(lineups.id, lineupId));
}

/** The lineup row the grace worker loaded: its id and the claim it judged. */
interface ClaimedLineup {
  id: number;
  pendingAdvanceAt: Date | null;
}

/**
 * Clear `pending_advance_at` only while the row still holds the captured
 * claim; queued jobs are left alone (see the header). Resolves `false`
 * (touching nothing) when a newer claim, or no claim, has replaced it.
 */
export async function releaseGraceClaim(
  db: Db,
  queue: GraceQueue,
  lineup: ClaimedLineup,
): Promise<boolean> {
  const { id: lineupId, pendingAdvanceAt: claim } = lineup;
  if (claim === null) {
    await clearAnyClaim(db, queue, lineupId);
    return true;
  }
  const [row] = await db
    .select({ pendingAdvanceAt: lineups.pendingAdvanceAt })
    .from(lineups)
    .where(eq(lineups.id, lineupId))
    .limit(1);
  if (row?.pendingAdvanceAt?.getTime() !== claim.getTime()) return false;
  await clearHeldClaim(db, lineupId, claim);
  return true;
}

/**
 * Compare-and-clear `pending_advance_at` (no job cancel): a no-op when a newer
 * claim replaced `claim` while the caller was judging it.
 */
export async function clearHeldClaim(
  db: Db,
  lineupId: number,
  claim: Date,
): Promise<void> {
  await db
    .update(lineups)
    .set({ pendingAdvanceAt: null, updatedAt: new Date() })
    .where(and(eq(lineups.id, lineupId), eq(lineups.pendingAdvanceAt, claim)));
}
