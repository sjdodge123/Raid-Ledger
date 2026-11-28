/**
 * ROK-2266 D9 (review MINOR-5) — `applyRefusal`, the pure "write nothing"
 * decision taken under the guild lock before the first write.
 */
import { applyRefusal } from './classic-roster.tx';

const NOW = new Date('2026-11-28T12:00:00Z');
const IDENTITY = { realmSlug: 'whitemane', guildSlug: 'guild01' };
const stored = (blizzardGuildId: number | null) => ({
  ...IDENTITY,
  snapshot: null,
  blizzardGuildId,
});

describe('applyRefusal — D9 guild id', () => {
  it('refuses a body with no guild id when the hub has a stored one', () => {
    expect(applyRefusal(stored(42), IDENTITY, null, NOW)).toEqual({
      kind: 'mismatch',
      reason:
        'Blizzard returned no guild id for whitemane/guild01, but this hub is guild id 42',
    });
  });

  it('refuses a different guild id', () => {
    expect(applyRefusal(stored(42), IDENTITY, 43, NOW)?.kind).toBe('mismatch');
  });

  it.each([
    [42, 42],
    [null, 42],
    [null, null],
  ])('accepts stored %p with body %p', (known, body) => {
    expect(applyRefusal(stored(known), IDENTITY, body, NOW)).toBeNull();
  });

  it('supersedes when the locked row has another slug', () => {
    const moved = { ...stored(42), guildSlug: 'guild02' };
    expect(applyRefusal(moved, IDENTITY, 42, NOW)).toEqual({
      kind: 'superseded',
    });
  });
});
