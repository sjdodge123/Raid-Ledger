/**
 * The two HONEST invite refusals (ROK-1455 D13, ROK-2326): the group's budget
 * and the inviter's own budget, each a 429 carrying
 * {@link LFG_INVITE_GROUP_CAP_CODE}. Both run inside the invite transaction,
 * after `takeInviteLocks` holds the game lock, so the counts are exact.
 * Split out of `lfg-invite.service.ts` for its 300-line cap.
 */
import { HttpException, HttpStatus } from '@nestjs/common';
import type { LfgDb } from './lfg-query.helpers';
import type { InviteIds } from './lfg-invite-payload.types';
import {
  LFG_INVITE_GROUP_CAP,
  LFG_INVITE_GROUP_CAP_CODE,
  LFG_INVITE_GROUP_CAP_MESSAGE,
  LFG_INVITE_INVITER_CAP_MESSAGE,
  LFG_INVITE_INVITER_LIMIT,
  groupWindowStart,
  inviterWindowStart,
} from './lfg-invite.constants';
import {
  countGroupInvitesSince,
  countInviterInvitesSince,
} from './lfg-invite.helpers';

/** An honest budget refusal: 429 + message + the code the web branches on. */
function capSpent(message: string): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      message,
      code: LFG_INVITE_GROUP_CAP_CODE,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/** AC3: the one HONEST refusal — the group's own budget, as a 429 (D13). */
export async function assertGroupCapNotSpent(
  tx: LfgDb,
  ids: InviteIds,
  now: Date,
): Promise<void> {
  const since = groupWindowStart(now);
  const sent = await countGroupInvitesSince(tx, ids.gameId, since, ids.scope);
  if (sent >= LFG_INVITE_GROUP_CAP)
    throw capSpent(LFG_INVITE_GROUP_CAP_MESSAGE);
}

/**
 * ROK-2326: the inviter's own budget for the game, as an honest 429. Counted
 * under the same game lock as the group cap, so it is exact under concurrency.
 */
export async function assertInviterCapNotSpent(
  tx: LfgDb,
  { inviterUserId, gameId }: InviteIds,
  now: Date,
): Promise<void> {
  const since = inviterWindowStart(now);
  const sent = await countInviterInvitesSince(tx, inviterUserId, gameId, since);
  if (sent >= LFG_INVITE_INVITER_LIMIT)
    throw capSpent(LFG_INVITE_INVITER_CAP_MESSAGE);
}
