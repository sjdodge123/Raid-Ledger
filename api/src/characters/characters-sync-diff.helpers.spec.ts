/**
 * ROK-2383 #44 — pure helpers behind the hourly auto-sync: the daily quest
 * rule and the "would this write change anything" comparison.
 */
import {
  QUEST_SYNC_INTERVAL_MS,
  SYNC_HEARTBEAT_INTERVAL_MS,
  hasSyncChanges,
  isQuestSyncDue,
  isSyncStampStale,
} from './characters-sync-diff.helpers';

const NOW = new Date('2026-11-30T12:10:00Z');

describe('isSyncStampStale — daily lastSyncedAt heartbeat (ROK-2383)', () => {
  const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

  it('is stale when the row was never stamped', () => {
    expect(isSyncStampStale(null, NOW)).toBe(true);
  });

  it('is fresh when the stamp is an hour old', () => {
    expect(isSyncStampStale(ago(60 * 60 * 1000), NOW)).toBe(false);
  });

  it('is fresh one minute before the heartbeat interval', () => {
    const justUnder = ago(SYNC_HEARTBEAT_INTERVAL_MS - 60_000);
    expect(isSyncStampStale(justUnder, NOW)).toBe(false);
  });

  it('is stale once the heartbeat interval (23 h) has elapsed', () => {
    expect(SYNC_HEARTBEAT_INTERVAL_MS).toBe(23 * 60 * 60 * 1000);
    expect(isSyncStampStale(ago(SYNC_HEARTBEAT_INTERVAL_MS), NOW)).toBe(true);
  });

  it('is stale when the stamp is in the future (clock skew)', () => {
    expect(isSyncStampStale(ago(-60 * 60 * 1000), NOW)).toBe(true);
  });
});

describe('isQuestSyncDue — boundary + clock skew (ROK-2383 review)', () => {
  const fetchedAgo = (ms: number): unknown => ({
    fetchedAt: new Date(NOW.getTime() - ms).toISOString(),
    completed: [1],
  });

  it('is not due one minute before the interval elapses', () => {
    const ago = QUEST_SYNC_INTERVAL_MS - 60_000;
    expect(isQuestSyncDue(fetchedAgo(ago), NOW)).toBe(false);
  });

  it('is due when the stored fetchedAt is in the future', () => {
    expect(isQuestSyncDue(fetchedAgo(-60 * 60 * 1000), NOW)).toBe(true);
  });
});

function questsFetchedAgo(ms: number): unknown {
  return {
    fetchedAt: new Date(NOW.getTime() - ms).toISOString(),
    completed: [1, 2],
  };
}

describe('isQuestSyncDue (ROK-2383)', () => {
  it('is due when no quest data is stored yet', () => {
    expect(isQuestSyncDue(null, NOW)).toBe(true);
  });

  it('is not due when the stored quests were fetched an hour ago', () => {
    expect(isQuestSyncDue(questsFetchedAgo(60 * 60 * 1000), NOW)).toBe(false);
  });

  it('is due once the stored quests are a day old', () => {
    expect(isQuestSyncDue(questsFetchedAgo(QUEST_SYNC_INTERVAL_MS), NOW)).toBe(
      true,
    );
  });

  it('is due when the stored fetchedAt is missing or unparseable', () => {
    expect(isQuestSyncDue({ completed: [] }, NOW)).toBe(true);
    expect(isQuestSyncDue({ fetchedAt: 'nope', completed: [] }, NOW)).toBe(
      true,
    );
  });
});

const STORED = {
  class: 'Mage',
  level: 25,
  itemLevel: 23,
  avatarUrl: 'https://a/1.jpg',
  equipment: {
    items: [{ slot: 'HEAD', id: 5 }],
    equippedItemLevel: 23,
    syncedAt: '2026-11-29T00:00:00.000Z',
  },
  talents: null,
  armoryProfessions: { primary: [], secondary: [], syncedAt: 'old' },
  armoryQuests: { fetchedAt: '2026-11-29T00:00:00.000Z', completed: [1] },
  lastSyncedAt: new Date('2026-11-29T00:00:00Z'),
};

function fields(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    class: 'Mage',
    level: 25,
    itemLevel: 23,
    avatarUrl: 'https://a/1.jpg',
    // jsonb comes back with its own key order and a fresh fetch stamp
    equipment: {
      syncedAt: NOW.toISOString(),
      equippedItemLevel: 23,
      items: [{ id: 5, slot: 'HEAD' }],
    },
    talents: null,
    armoryProfessions: { secondary: [], primary: [], syncedAt: 'new' },
    lastSyncedAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

describe('hasSyncChanges (ROK-2383)', () => {
  it('ignores the sync stamps, jsonb key order and fetch-time syncedAt', () => {
    expect(hasSyncChanges(STORED, fields())).toBe(false);
  });

  it('reports a change when a scalar column differs', () => {
    expect(hasSyncChanges(STORED, fields({ level: 26 }))).toBe(true);
  });

  it('reports a change when a jsonb payload differs', () => {
    const equipment = { items: [{ slot: 'HEAD', id: 6 }], syncedAt: 'x' };
    expect(
      hasSyncChanges(STORED, fields({ equipment: { ...equipment } })),
    ).toBe(true);
  });

  it('reports a change when a freshly fetched quest stamp moves', () => {
    const armoryQuests = { fetchedAt: NOW.toISOString(), completed: [1] };
    expect(hasSyncChanges(STORED, fields({ armoryQuests }))).toBe(true);
  });

  it('treats a key the stored row lacks as a change', () => {
    expect(hasSyncChanges(STORED, fields({ renderUrl: 'https://r' }))).toBe(
      true,
    );
  });

  it('treats an undefined optional property like JSON does', () => {
    const armoryQuests = {
      fetchedAt: '2026-11-29T00:00:00.000Z',
      completed: [1],
      completedTruncated: undefined,
    };
    expect(hasSyncChanges(STORED, fields({ armoryQuests }))).toBe(false);
  });
});
