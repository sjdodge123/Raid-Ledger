/**
 * ROK-2372 §7 — the LFG-born poll's group read: D2 (exactly one keyed group),
 * D3 (adapter only), D4 (miss or throw → null, logged).
 */
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import type {
  LfgGroupingAdapter,
  LfgLockInPatch,
} from '../plugins/plugin-host/lfg-grouping.adapter';
import type { LfgPollCarryoverDeps } from './lfg-poll-carryover.helpers';
import {
  loadLfgPollLockInPatch,
  pickSingleGroupKey,
  toLfgPollGroupDto,
} from './lfg-poll-group.helpers';

const GAME = { gameId: 7, gameSlug: 'world-of-warcraft-classic' };
const KEY = 'dungeon:36';
const DESCRIPTOR = {
  key: KEY,
  label: 'The Deadmines',
  kind: 'dungeon' as const,
  size: 5,
  rosterShape: { tank: 1, healer: 1, dps: 3 },
};
const PATCH: LfgLockInPatch = {
  title: 'The Deadmines',
  slotConfig: { type: 'mmo', tank: 1, healer: 1, dps: 3, flex: 0 },
  contentInstances: [{ id: 36, name: 'The Deadmines' }],
  carryover: new Map(),
};

function makeAdapter(
  overrides: Partial<LfgGroupingAdapter> = {},
): LfgGroupingAdapter {
  return {
    behaviourId: 'spec-grouping',
    listGroups: jest.fn().mockResolvedValue([]),
    describeGroup: jest.fn().mockResolvedValue(DESCRIPTOR),
    saveHandDetail: jest.fn(),
    readMemberDetails: jest.fn().mockResolvedValue(new Map()),
    buildLockInPatch: jest.fn().mockResolvedValue(PATCH),
    buildCarryover: jest.fn().mockResolvedValue(new Map()),
    ...overrides,
  };
}

/** First query (match → game) ends at limit; second (hands) at where. */
function seedDb(hands: { intentId: number; groupKey: string }[]): MockDb {
  const db = createDrizzleMock();
  db.limit.mockResolvedValueOnce([GAME]);
  db.where.mockReturnValueOnce(db).mockResolvedValueOnce(hands);
  return db;
}

function makeDeps(
  db: MockDb,
  adapter: LfgGroupingAdapter | null,
): LfgPollCarryoverDeps & { logger: { warn: jest.Mock } } {
  return {
    db: db as unknown as LfgPollCarryoverDeps['db'],
    lfgGrouping: {
      getAdapter: jest.fn().mockReturnValue(adapter ?? undefined),
    },
    logger: { warn: jest.fn() },
  };
}

describe('pickSingleGroupKey (D2)', () => {
  it('returns the one keyed group with all its hands', () => {
    expect(
      pickSingleGroupKey([
        { intentId: 1, groupKey: KEY },
        { intentId: 2, groupKey: KEY },
        { intentId: 3, groupKey: '' },
      ]),
    ).toEqual({ key: KEY, intentIds: [1, 2] });
  });

  it('is "none" for the Any group only and for no hands', () => {
    expect(pickSingleGroupKey([{ intentId: 1, groupKey: '' }])).toBe('none');
    expect(pickSingleGroupKey([])).toBe('none');
  });

  it('is "many" when two keyed groups converted into the poll', () => {
    expect(
      pickSingleGroupKey([
        { intentId: 1, groupKey: KEY },
        { intentId: 2, groupKey: 'dungeon:48' },
      ]),
    ).toBe('many');
  });
});

describe('loadLfgPollLockInPatch', () => {
  it('one keyed group → the adapter descriptor and patch for its hands', async () => {
    const adapter = makeAdapter();
    const deps = makeDeps(
      seedDb([
        { intentId: 1, groupKey: KEY },
        { intentId: 2, groupKey: KEY },
      ]),
      adapter,
    );

    const result = await loadLfgPollLockInPatch(deps, 99);

    expect(result).toEqual({ group: DESCRIPTOR, patch: PATCH });
    expect(adapter.buildLockInPatch).toHaveBeenCalledWith(deps.db, {
      gameId: GAME.gameId,
      groupKey: KEY,
      memberIntentIds: [1, 2],
    });
  });

  it('the Any group only → null, adapter never asked', async () => {
    const adapter = makeAdapter();
    const deps = makeDeps(seedDb([{ intentId: 1, groupKey: '' }]), adapter);

    expect(await loadLfgPollLockInPatch(deps, 99)).toBeNull();
    expect(adapter.buildLockInPatch).not.toHaveBeenCalled();
  });

  it('two keyed groups → null and a warn', async () => {
    const deps = makeDeps(
      seedDb([
        { intentId: 1, groupKey: KEY },
        { intentId: 2, groupKey: 'dungeon:48' },
      ]),
      makeAdapter(),
    );

    expect(await loadLfgPollLockInPatch(deps, 99)).toBeNull();
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('more than one LFG group'),
    );
  });

  it('no active adapter (plugin off) → null', async () => {
    const deps = makeDeps(seedDb([{ intentId: 1, groupKey: KEY }]), null);

    expect(await loadLfgPollLockInPatch(deps, 99)).toBeNull();
  });

  it('no registry at all → null without touching the db', async () => {
    const db = createDrizzleMock();
    const result = await loadLfgPollLockInPatch(
      {
        db: db as unknown as LfgPollCarryoverDeps['db'],
        logger: { warn: jest.fn() },
      },
      99,
    );

    expect(result).toBeNull();
    expect(db.select).not.toHaveBeenCalled();
  });

  it('describeGroup null (key no longer known) → null', async () => {
    const adapter = makeAdapter({
      describeGroup: jest.fn().mockResolvedValue(null),
    });
    const deps = makeDeps(seedDb([{ intentId: 1, groupKey: KEY }]), adapter);

    expect(await loadLfgPollLockInPatch(deps, 99)).toBeNull();
  });

  it('a patch without an instance (catalogue miss) → null', async () => {
    const adapter = makeAdapter({
      buildLockInPatch: jest.fn().mockResolvedValue({ carryover: new Map() }),
    });
    const deps = makeDeps(seedDb([{ intentId: 1, groupKey: KEY }]), adapter);

    expect(await loadLfgPollLockInPatch(deps, 99)).toBeNull();
  });

  it('the adapter throws → null and a warn, never a throw', async () => {
    const adapter = makeAdapter({
      buildLockInPatch: jest
        .fn()
        .mockRejectedValue(new Error('catalogue down')),
    });
    const deps = makeDeps(seedDb([{ intentId: 1, groupKey: KEY }]), adapter);

    expect(await loadLfgPollLockInPatch(deps, 99)).toBeNull();
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('catalogue down'),
    );
  });
});

describe('toLfgPollGroupDto', () => {
  it('maps the descriptor and the patch instance ids', () => {
    expect(toLfgPollGroupDto({ group: DESCRIPTOR, patch: PATCH })).toEqual({
      key: KEY,
      label: 'The Deadmines',
      kind: 'dungeon',
      rosterShape: { tank: 1, healer: 1, dps: 3 },
      contentInstanceIds: [36],
    });
  });

  it('omits rosterShape when the group has none', () => {
    const { rosterShape: _r, ...bare } = DESCRIPTOR;
    void _r;
    const dto = toLfgPollGroupDto({ group: bare, patch: PATCH });

    expect('rosterShape' in dto).toBe(false);
  });
});
