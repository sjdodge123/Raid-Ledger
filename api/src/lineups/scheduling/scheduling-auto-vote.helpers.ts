/**
 * The suggester's automatic yes-vote on the slot they just suggested.
 * Extracted from `scheduling.service.ts` for the 300-line cap (ROK-2372).
 */
import type { Logger } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { ScheduleVoteSource } from '@raid-ledger/contract';
import type * as schema from '../../drizzle/schema';
import { errorStack } from '../../common/error-format.helpers';
import {
  insertScheduleVote,
  ensureMatchMember,
} from './scheduling-query.helpers';
import { syncSchedulingSubmittedAt } from './scheduling-submitted-at.helpers';
import { lockMatchMember } from './scheduling-member-lock.helpers';

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Auto-vote for a newly suggested slot and enroll the suggester as a
 * member — atomically, so a partial failure can't leave a voter without
 * membership (they couldn't self-heal: re-suggesting 400s on the 15-min
 * duplicate window). A failure never blocks the suggest itself; the
 * suggester can still tap the slot to vote, which enrolls them.
 *
 * @param db - Drizzle database handle.
 * @param logger - Where a failed auto-vote is logged.
 * @returns true once the vote's transaction committed.
 */
export async function autoVoteForSlot(
  db: Db,
  logger: Pick<Logger, 'warn'>,
  slotId: number,
  matchId: number,
  userId: number,
  source: ScheduleVoteSource = 'web',
): Promise<boolean> {
  try {
    await db.transaction(async (tx) => {
      // ROK-2020: serialise with a concurrent participant removal.
      await lockMatchMember(tx, matchId, userId);
      await insertScheduleVote(tx, slotId, userId, 'yes', source);
      await ensureMatchMember(tx, matchId, userId);
      // ROK-1544: the auto-vote is a real vote, so it stamps like one —
      // on the SAME tx, so the stamp can never outlive a rolled-back vote.
      await syncSchedulingSubmittedAt(tx, matchId, userId);
    });
    return true;
  } catch (err) {
    logger.warn(
      `Auto-vote failed for slot ${slotId} user ${userId}`,
      errorStack(err),
    );
    return false;
  }
}
