/** ROK-2458 §1 — open roles per event, mirroring `isEventAtCapacity`. */
import { openRolesFor, type RoleCounts } from './guild-motd-open-roles.helpers';

const counts = (o: Record<string, number> = {}): RoleCounts =>
  new Map(Object.entries(o));
const mmo = (cfg: object = {}) => ({
  slotConfig: { type: 'mmo', ...cfg },
  maxAttendees: null,
});

describe('openRolesFor', () => {
  it('MMO with defaults (2/4/14, no flex): every role open when empty', () => {
    expect(openRolesFor(mmo(), counts())).toEqual(['tank', 'healer', 'dps']);
  });

  it('MMO: a role at its slot count is not open', () => {
    expect(openRolesFor(mmo(), counts({ tank: 2, healer: 1 }))).toEqual([
      'healer',
      'dps',
    ]);
    expect(
      openRolesFor(
        mmo({ tank: 1, healer: 1, dps: 3 }),
        counts({ tank: 1, healer: 1, dps: 2 }),
      ),
    ).toEqual(['dps']);
  });

  it('MMO: flex room prints any role (Q1)', () => {
    expect(
      openRolesFor(
        mmo({ tank: 1, healer: 1, dps: 1, flex: 2 }),
        counts({ tank: 1, healer: 1, dps: 1, flex: 1 }),
      ),
    ).toBe('any');
  });

  it('MMO: full by total occupied → not listed', () => {
    expect(
      openRolesFor(
        mmo({ tank: 1, healer: 1, dps: 1 }),
        counts({ tank: 1, healer: 1, dps: 1 }),
      ),
    ).toBeNull();
  });

  it('MMO: any non-bench row (e.g. player) counts toward the total, as isEventAtCapacity does', () => {
    expect(
      openRolesFor(
        mmo({ tank: 1, healer: 1, dps: 1 }),
        counts({ tank: 1, healer: 1, player: 1 }),
      ),
    ).toBeNull();
  });

  it('bench rows never occupy a slot', () => {
    expect(
      openRolesFor(
        mmo({ tank: 1, healer: 1, dps: 1 }),
        counts({ tank: 1, healer: 1, bench: 9 }),
      ),
    ).toEqual(['dps']);
  });

  it('generic slotConfig: any role until player count reached', () => {
    const generic = {
      slotConfig: { type: 'generic', player: 5 },
      maxAttendees: null,
    };
    expect(openRolesFor(generic, counts({ player: 4 }))).toBe('any');
    expect(openRolesFor(generic, counts({ player: 5 }))).toBeNull();
  });

  it('maxAttendees only: any role until reached', () => {
    const capped = { slotConfig: null, maxAttendees: 3 };
    expect(openRolesFor(capped, counts({ player: 2 }))).toBe('any');
    expect(openRolesFor(capped, counts({ player: 3 }))).toBeNull();
  });

  it('unlimited (no slotConfig, no maxAttendees, or generic without player) → any role', () => {
    expect(
      openRolesFor(
        { slotConfig: null, maxAttendees: null },
        counts({ player: 99 }),
      ),
    ).toBe('any');
    expect(
      openRolesFor(
        { slotConfig: { type: 'generic' }, maxAttendees: 2 },
        counts({ player: 9 }),
      ),
    ).toBe('any');
  });
});
