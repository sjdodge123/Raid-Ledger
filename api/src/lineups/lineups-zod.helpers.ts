/**
 * ROK-2404 — one 400 shape for every lineups-controller body that fails its
 * Zod schema.
 *
 * Throwing `flatten().fieldErrors` alone dropped every schema-level refine:
 * `PATCH /lineups/:id/metadata {}` fails `UpdateLineupMetadataSchema`'s
 * "at least one field" refine, which lands in `formErrors`, so the 400 body
 * was an empty `{}` that told the caller nothing. Mirrors
 * `lfg.controller.ts` (`convert`): the field map when any field is at fault —
 * the shape callers already read — else the form-level messages.
 */
import { BadRequestException } from '@nestjs/common';
import type { ZodError } from 'zod';

/** Build the 400 for a failed `safeParse`; the caller throws it. */
export function zodBadRequest(error: ZodError): BadRequestException {
  const { fieldErrors, formErrors } = error.flatten();
  return new BadRequestException(
    Object.keys(fieldErrors).length > 0 ? fieldErrors : formErrors,
  );
}
