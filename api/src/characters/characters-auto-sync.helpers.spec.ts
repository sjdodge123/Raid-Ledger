/**
 * ROK-2383 #44 — the hourly auto-sync fetches quests once a day and skips
 * the UPDATE when nothing the sync writes has changed.
 */
import { createDrizzleMock } from '../common/testing/drizzle-mock';
import type * as schema from '../drizzle/schema';
import { syncAllCharacters } from './characters-auto-sync.helpers';
import { foreverExternalPolicy } from '../plugins/wow-common/forever-armory-switch';

type Row = typeof schema.characters.$inferSelect;

const NOW = new Date('2026-11-30T12:10:00Z');
const HOUR = 60 * 60 * 1000;

function questsFetched(msAgo: number): Row['armoryQuests'] {
  const fetchedAt = new Date(NOW.getTime() - msAgo).toISOString();
  return { fetchedAt, completed: [101, 102] };
}

/** A synced Forever row already holding what the adapter returns below. */
function row(over: Partial<Row> = {}): Row {
  return {
    id: 'char-1',
    userId: 7,
    gameId: 3,
    name: 'Ana Forever',
    realm: null,
    class: 'Mage',
    spec: 'Frost',
    role: 'dps',
    roleOverride: null,
    isMain: true,
    itemLevel: 23,
    externalId: null,
    avatarUrl: null,
    renderUrl: null,
    level: 25,
    race: 'Human',
    gender: null,
    faction: 'alliance',
    lastSyncedAt: new Date(NOW.getTime() - HOUR),
    profileUrl: null,
    region: 'us',
    ruleset: 'pvp',
    addonGuid: null,
    gameVariant: 'wow_forever',
    equipment: { equippedItemLevel: 23, items: [], syncedAt: 'an hour ago' },
    talents: null,
    professions: null,
    armoryProfessions: null,
    armoryQuests: questsFetched(HOUR),
    displayOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

function adapterReturning(level: number) {
  return {
    fetchProfile: jest.fn().mockResolvedValue({
      name: 'Ana Forever',
      realm: null,
      class: 'Mage',
      spec: 'Frost',
      role: 'dps',
      level,
      race: 'Human',
      faction: 'alliance',
      itemLevel: 23,
      avatarUrl: null,
      renderUrl: null,
      profileUrl: null,
    }),
    fetchSpecialization: jest
      .fn()
      .mockResolvedValue({ spec: null, role: null, talents: null }),
    fetchEquipment: jest.fn().mockResolvedValue({
      syncedAt: NOW.toISOString(),
      items: [],
      equippedItemLevel: 23,
    }),
    fetchProfessions: jest.fn().mockResolvedValue(null),
    fetchQuests: jest.fn().mockResolvedValue(questsFetched(0)),
  };
}

async function runSync(
  stored: Row,
  adapter: ReturnType<typeof adapterReturning>,
) {
  const db = createDrizzleMock();
  db.where.mockReturnValueOnce(Promise.resolve([stored]));
  db.limit.mockResolvedValueOnce([{ apiNamespacePrefix: 'classicforever' }]);
  const logger = { log: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  const pending = syncAllCharacters(
    db as never,
    () => adapter as never,
    logger,
    foreverExternalPolicy(true),
    NOW,
  );
  await jest.runAllTimersAsync();
  return { db, logger, result: await pending };
}

describe('syncAllCharacters — daily quests + change-only writes (ROK-2383)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('skips the quest call on an hourly run and leaves stored quests alone', async () => {
    const adapter = adapterReturning(26);
    const { db } = await runSync(row(), adapter);
    expect(adapter.fetchQuests).not.toHaveBeenCalled();
    expect(db.update).toHaveBeenCalledTimes(1);
    expect(db.set.mock.calls[0]?.[0]).toMatchObject({ level: 26 });
    expect(db.set.mock.calls[0]?.[0]).not.toHaveProperty('armoryQuests');
  });

  it('fetches and writes quests once the stored ones are a day old', async () => {
    const adapter = adapterReturning(25);
    const stored = row({ armoryQuests: questsFetched(24 * HOUR) });
    const { db } = await runSync(stored, adapter);
    expect(adapter.fetchQuests).toHaveBeenCalledTimes(1);
    expect(db.set).toHaveBeenCalledWith(
      expect.objectContaining({ armoryQuests: questsFetched(0) }),
    );
  });

  it('fetches quests when none are stored yet', async () => {
    const adapter = adapterReturning(25);
    await runSync(row({ armoryQuests: null }), adapter);
    expect(adapter.fetchQuests).toHaveBeenCalledTimes(1);
  });

  it('issues no UPDATE when nothing the sync writes has changed', async () => {
    const { db, logger, result } = await runSync(row(), adapterReturning(25));
    expect(db.update).not.toHaveBeenCalled();
    expect(db.set).not.toHaveBeenCalled();
    expect(result).toEqual({ synced: 1, failed: 0 });
    expect(logger.log).toHaveBeenCalledWith(
      'Auto-sync: 0 written, 1 unchanged (no write)',
    );
  });
});

describe('syncAllCharacters — daily lastSyncedAt heartbeat (ROK-2383)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('stamps only lastSyncedAt/updatedAt when unchanged but the stamp is 23 h old', async () => {
    const stale = row({ lastSyncedAt: new Date(NOW.getTime() - 23 * HOUR) });
    const { db, logger, result } = await runSync(stale, adapterReturning(25));
    expect(db.update).toHaveBeenCalledTimes(1);
    expect(db.set.mock.calls).toEqual([
      [{ lastSyncedAt: NOW, updatedAt: NOW }],
    ]);
    expect(result).toEqual({ synced: 1, failed: 0 });
    expect(logger.log).toHaveBeenCalledWith(
      'Auto-sync: 0 written, 1 unchanged (no write)',
    );
  });

  it('stamps only lastSyncedAt/updatedAt when unchanged and never stamped', async () => {
    const never = row({ lastSyncedAt: null });
    const { db } = await runSync(never, adapterReturning(25));
    expect(db.set.mock.calls).toEqual([
      [{ lastSyncedAt: NOW, updatedAt: NOW }],
    ]);
  });

  it('issues no write when unchanged and the stamp is just under 23 h old', async () => {
    const fresh = row({
      lastSyncedAt: new Date(NOW.getTime() - 23 * HOUR + 60_000),
    });
    const { db } = await runSync(fresh, adapterReturning(25));
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe('syncAllCharacters — change detection + selected columns (ROK-2383)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('issues the UPDATE when a synced field changed', async () => {
    const { db, result } = await runSync(row(), adapterReturning(26));
    expect(db.update).toHaveBeenCalledTimes(1);
    expect(db.set).toHaveBeenCalledWith(expect.objectContaining({ level: 26 }));
    expect(result).toEqual({ synced: 1, failed: 0 });
  });

  it('selects only the columns the sync reads, not user-entered jsonb', async () => {
    const { db } = await runSync(row(), adapterReturning(25));
    const used = ['id', 'name', 'equipment', 'armoryQuests', 'lastSyncedAt'];
    for (const key of used) {
      expect(db.select.mock.calls[0]?.[0]).toHaveProperty(key);
    }
    expect(db.select.mock.calls[0]?.[0]).not.toHaveProperty('professions');
    expect(db.select.mock.calls[0]?.[0]).not.toHaveProperty('addonGuid');
  });
});
