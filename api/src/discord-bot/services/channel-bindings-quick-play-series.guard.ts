/**
 * ROK-2413: an admin edit never leaves a series-scoped binding with the Quick
 * Play Announcements purpose. The Quick Play lookup reads only non-series rows,
 * so the row would post nothing and the series would lose its channel. `/bind`
 * refuses the series option separately (`QP_WITH_SERIES_ERROR`).
 *
 * Checks the RESOLVED purpose (patched, else current), the same way the removed
 * ROK-2412 stream guard did: a legacy row already in that state is refused on
 * any edit that keeps the purpose, so the admin must re-purpose or delete it.
 */
import { BadRequestException } from '@nestjs/common';
import {
  QUICK_PLAY_FORBIDS_SERIES_CODE,
  QUICK_PLAY_SERIES_EDIT_ERROR,
} from '@raid-ledger/contract';

/** Throw a 400 when the resolved purpose is Quick Play on a series row. */
export function assertQuickPlayNotSeries(
  resolvedPurpose: string,
  recurrenceGroupId: string | null | undefined,
): void {
  if (resolvedPurpose !== 'quick-play-announcements') return;
  if (recurrenceGroupId == null) return;
  throw new BadRequestException({
    message: 'Invalid channel binding',
    code: QUICK_PLAY_FORBIDS_SERIES_CODE,
    field: 'bindingPurpose',
    errors: [`bindingPurpose: ${QUICK_PLAY_SERIES_EDIT_ERROR}`],
  });
}
