/**
 * ROK-2404 — a lineups-controller 400 must carry the reason. A schema-level
 * refine (no single field at fault) used to answer with an empty `{}` body.
 */
import { UpdateLineupMetadataSchema } from '@raid-ledger/contract';
import { zodBadRequest } from './lineups-zod.helpers';

/** Parse `input`, failing loudly if it unexpectedly passes the schema. */
function parseError(input: unknown) {
  const parsed = UpdateLineupMetadataSchema.safeParse(input);
  if (parsed.success) throw new Error('fixture unexpectedly passed the schema');
  return parsed.error;
}

describe('zodBadRequest (ROK-2404)', () => {
  it('a refine-only failure (PATCH metadata {}) carries the refine message', () => {
    const exception = zodBadRequest(parseError({}));

    expect(exception.getStatus()).toBe(400);
    expect(JSON.stringify(exception.getResponse())).toContain(
      'At least one of title, description or nominationTargetPct must be provided',
    );
  });

  it('a field failure keeps the existing field-map body', () => {
    const exception = zodBadRequest(parseError({ title: '' }));

    expect(exception.getStatus()).toBe(400);
    expect(exception.getResponse()).toEqual({ title: [expect.any(String)] });
  });
});
