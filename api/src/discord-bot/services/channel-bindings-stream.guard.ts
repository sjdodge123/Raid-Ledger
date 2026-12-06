/**
 * ROK-2412 (Codex P2-2): an admin edit never turns a series-scoped binding
 * into Stream Announcements. The announcer reads only non-series rows, so the
 * row would post nothing and stop routing the series. `/bind` refuses the
 * series option separately (`STREAM_WITH_SERIES_ERROR`, D10).
 */
import { BadRequestException } from '@nestjs/common';
import { STREAM_SERIES_EDIT_ERROR } from '@raid-ledger/contract';

export const STREAM_FORBIDS_SERIES_CODE = 'BINDING_STREAM_FORBIDS_SERIES';

/** Throw a 400 when the resolved purpose is Stream on a series row. */
export function assertStreamNotSeries(
  resolvedPurpose: string,
  recurrenceGroupId: string | null | undefined,
): void {
  if (resolvedPurpose !== 'stream-announcements') return;
  if (recurrenceGroupId == null) return;
  throw new BadRequestException({
    message: 'Invalid channel binding',
    code: STREAM_FORBIDS_SERIES_CODE,
    field: 'bindingPurpose',
    errors: [`bindingPurpose: ${STREAM_SERIES_EDIT_ERROR}`],
  });
}
