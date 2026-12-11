/**
 * ROK-2454 (TECH-DEBT 4736) — a failed grace worker releases the claim it
 * judged on, and only that one. The old release cleared `pending_advance_at`
 * by lineup id alone, so a worker failing on a stale claim A could clear (and
 * cancel the job of) a newer claim B made in the same instant; early advance
 * then waited for the next mutation to re-claim.
 *
 * Order (Codex round 3 P2 on ROK-1253): the job is cancelled BEFORE the clear,
 * so a claim made right after the clear keeps its freshly enqueued job. The
 * cancel shares one job id per lineup, so it only runs while the row still
 * carries the captured claim; the clear itself is compare-and-clear.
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

/**
 * Cancel the grace job + clear `pending_advance_at` only while the row still
 * holds `claim`. Resolves `false` (touching nothing) when a newer claim, or no
 * claim, has replaced it.
 */
export async function releaseGraceClaim(
  db: Db,
  queue: GraceQueue,
  lineupId: number,
  claim: Date | null,
): Promise<boolean> {
  if (claim === null) {
    await clearAnyClaim(db, queue, lineupId);
    return true;
  }
  const [row] = await db
    .select({ at: lineups.pendingAdvanceAt })
    .from(lineups)
    .where(eq(lineups.id, lineupId))
    .limit(1);
  if (row?.at?.getTime() !== claim.getTime()) return false;
  await queue.cancelGraceAdvance(lineupId);
  await db
    .update(lineups)
    .set({ pendingAdvanceAt: null, updatedAt: new Date() })
    .where(and(eq(lineups.id, lineupId), eq(lineups.pendingAdvanceAt, claim)));
  return true;
}
