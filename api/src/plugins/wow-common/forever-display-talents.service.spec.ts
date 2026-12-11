import { Logger } from '@nestjs/common';
import type { AddonTalentNode } from '@raid-ledger/contract';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../drizzle/schema';
import type { DisplayTalentsRow } from '../plugin-host/extension-points';
import { loadForeverCharSnapshot } from './forever-char-snapshot.query';
import { ForeverDisplayTalentsService } from './forever-display-talents.service';

jest.mock('./forever-char-snapshot.query', () => ({
  loadForeverCharSnapshot: jest.fn(),
}));
const loadMock = loadForeverCharSnapshot as jest.MockedFunction<
  typeof loadForeverCharSnapshot
>;

const CAPTURED = new Date('2026-10-09T12:00:00.000Z');
const ORIGINS = [1020, 5020, 9080];

/** One node per (tree, col) at row 0 for the given group origins. */
function positioned(origins: number[]): AddonTalentNode[] {
  return origins.flatMap((o, t) =>
    [0, 1].map((c) => ({
      nodeId: 100 + t * 10 + c,
      rank: 1,
      posX: o + c * 600,
      posY: 2130,
    })),
  );
}

type Snapshot = NonNullable<
  Awaited<ReturnType<typeof loadForeverCharSnapshot>>
>;

/** A loader row whose talents carry the given typed snapshot nodes. */
function snapshot(nodes: AddonTalentNode[]): Snapshot {
  return {
    data: { gear: [], lockouts: [], talents: { configId: 7, nodes } },
    capturedAt: CAPTURED,
  };
}

const row = (over: Partial<DisplayTalentsRow> = {}): DisplayTalentsRow => ({
  id: 'char-1',
  gameVariant: 'wow_forever',
  talents: null,
  lastSyncedAt: null,
  ...over,
});

describe('ForeverDisplayTalentsService (ROK-1744)', () => {
  const db = {} as PostgresJsDatabase<typeof schema>;
  let service: ForeverDisplayTalentsService;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    loadMock.mockReset();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    service = new ForeverDisplayTalentsService(db);
  });
  afterEach(() => warn.mockRestore());

  it('a non-Forever variant is undefined without querying', async () => {
    expect(
      await service.resolve(row({ gameVariant: 'classic_anniversary' })),
    ).toBeUndefined();
    expect(loadMock).not.toHaveBeenCalled();
  });

  it('no snapshot (or not on the Forever game) is undefined', async () => {
    loadMock.mockResolvedValue(null);
    expect(await service.resolve(row())).toBeUndefined();
    expect(loadMock).toHaveBeenCalledWith(db, 'char-1');
  });
});

describe('ForeverDisplayTalentsService newest-wins + mapping (D4)', () => {
  const db = {} as PostgresJsDatabase<typeof schema>;
  let service: ForeverDisplayTalentsService;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    loadMock.mockReset();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    service = new ForeverDisplayTalentsService(db);
  });
  afterEach(() => warn.mockRestore());

  it('stored talents with no trees never win, even synced after the capture (ROK-2138 D9)', async () => {
    loadMock.mockResolvedValue(snapshot(positioned(ORIGINS)));
    const dto = await service.resolve(
      row({ talents: { trees: [] }, lastSyncedAt: '2026-10-10T00:00:00.000Z' }),
    );
    expect(dto?.source).toBe('addon');
  });

  it('stored talents with no trees yield the addon DTO', async () => {
    loadMock.mockResolvedValue(snapshot(positioned(ORIGINS)));
    const dto = await service.resolve(
      row({ talents: { trees: [] }, lastSyncedAt: '2026-10-01T00:00:00.000Z' }),
    );
    expect(dto).toMatchObject({
      format: 'forever',
      source: 'addon',
      syncedAt: CAPTURED.toISOString(),
      configId: 7,
      layout: 'grid',
    });
    expect(dto?.nodes).toHaveLength(6);
  });

  it('null stored talents with a newer lastSyncedAt still yield the DTO', async () => {
    loadMock.mockResolvedValue(snapshot([{ nodeId: 1, rank: 2 }]));
    const dto = await service.resolve(
      row({ lastSyncedAt: '2026-10-10T00:00:00.000Z' }),
    );
    expect(dto).toMatchObject({
      layout: 'list',
      nodes: [{ nodeId: 1, rank: 2 }],
    });
  });

  it('an empty node list is undefined', async () => {
    loadMock.mockResolvedValue(snapshot([]));
    expect(await service.resolve(row())).toBeUndefined();
  });
});

describe('ForeverDisplayTalentsService typed snapshot nodes (ROK-1742 schema)', () => {
  const db = {} as PostgresJsDatabase<typeof schema>;
  let service: ForeverDisplayTalentsService;

  beforeEach(() => {
    loadMock.mockReset();
    service = new ForeverDisplayTalentsService(db);
  });

  it('a schema-1 node set (nodeId/rank/entryId only) is a list without entryId', async () => {
    loadMock.mockResolvedValue(
      snapshot([
        { nodeId: 3, rank: 1, entryId: 30 },
        { nodeId: 4, rank: 2 },
      ]),
    );
    const dto = await service.resolve(row());
    expect(dto?.layout).toBe('list');
    expect(dto?.nodes).toEqual([
      { nodeId: 3, rank: 1 },
      { nodeId: 4, rank: 2 },
    ]);
  });

  it('a legacy row with no talents block is undefined', async () => {
    loadMock.mockResolvedValue({
      data: { gear: [], lockouts: [] },
      capturedAt: CAPTURED,
    } as unknown as Snapshot);
    expect(await service.resolve(row())).toBeUndefined();
  });
});

describe('ForeverDisplayTalentsService origin sanity check (Druid ruling)', () => {
  const db = {} as PostgresJsDatabase<typeof schema>;
  let service: ForeverDisplayTalentsService;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    loadMock.mockReset();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    service = new ForeverDisplayTalentsService(db);
  });
  afterEach(() => warn.mockRestore());

  it('warns once for a shifted origin set, never bails', async () => {
    loadMock.mockResolvedValue(snapshot(positioned([1020, 5020, 9200])));
    const first = await service.resolve(row());
    await service.resolve(row());
    expect(first?.layout).toBe('grid');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('1020/5020/9200');
  });

  it('does not warn for the known 1020/5020/9080 origins', async () => {
    loadMock.mockResolvedValue(snapshot(positioned(ORIGINS)));
    await service.resolve(row());
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('ForeverDisplayTalentsService dropped talent nodes (ROK-2551 review)', () => {
  const db = {} as PostgresJsDatabase<typeof schema>;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    loadMock.mockReset();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('warns once per character with the count and ids, not on every view', async () => {
    const service = new ForeverDisplayTalentsService(db);
    loadMock.mockResolvedValue(
      snapshot([
        { nodeId: 1, rank: 1 },
        { nodeId: 2, rank: -1 },
      ]),
    );
    await service.resolve(row());
    await service.resolve(row());
    expect(warn.mock.calls).toEqual([
      ['Dropped 1 invalid talent node(s) for character char-1: 2'],
    ]);
  });

  it('every node invalid keeps the no-data fallback, not an empty tree (batch O Codex P3)', async () => {
    const service = new ForeverDisplayTalentsService(db);
    loadMock.mockResolvedValue(
      snapshot([
        { nodeId: 1, rank: -1 },
        { nodeId: 2, rank: -1 },
      ]),
    );
    const dto = await service.resolve(row({ gameVariant: null }));
    expect({ dto }).toEqual({ dto: undefined });
  });
});

describe('ForeverDisplayTalentsService Blizzard talents (ROK-2110)', () => {
  const db = {} as PostgresJsDatabase<typeof schema>;
  let service: ForeverDisplayTalentsService;
  let warn: jest.SpyInstance;
  const blizzardTalents = {
    format: 'classic',
    trees: [
      {
        name: 'Arms',
        spentPoints: 3,
        talents: [{ name: 'A', id: 11, rank: 3, tierIndex: 0, columnIndex: 0 }],
      },
    ],
    summary: '3',
  };
  const NEWER = '2026-10-10T00:00:00.000Z';
  const OLDER = '2026-10-01T00:00:00.000Z';

  beforeEach(() => {
    loadMock.mockReset();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    service = new ForeverDisplayTalentsService(db);
  });
  afterEach(() => warn.mockRestore());

  it('(a) no snapshot → the Blizzard DTO dated lastSyncedAt', async () => {
    loadMock.mockResolvedValue(null);
    const dto = await service.resolve(
      row({ talents: blizzardTalents, lastSyncedAt: OLDER }),
    );
    expect(dto).toMatchObject({
      source: 'blizzard',
      syncedAt: OLDER,
      layout: 'grid',
      trees: [{ index: 0, spent: 3, name: 'Arms' }],
      nodes: [{ nodeId: 11, rank: 3, tree: 0, row: 0, col: 0 }],
    });
  });

  it('(b) Blizzard synced after the capture → the Blizzard DTO', async () => {
    loadMock.mockResolvedValue(snapshot(positioned(ORIGINS)));
    const dto = await service.resolve(
      row({ talents: blizzardTalents, lastSyncedAt: NEWER }),
    );
    expect(dto?.source).toBe('blizzard');
    expect(dto?.syncedAt).toBe(NEWER);
  });

  it('(c) AC12: snapshot newer than the Blizzard sync → still the Blizzard DTO', async () => {
    loadMock.mockResolvedValue(snapshot(positioned(ORIGINS)));
    const dto = await service.resolve(
      row({ talents: blizzardTalents, lastSyncedAt: OLDER }),
    );
    expect(dto?.source).toBe('blizzard');
    expect(dto?.syncedAt).toBe(OLDER);
  });

  it('AC12: unconvertible Blizzard talents (never synced) → the addon DTO', async () => {
    loadMock.mockResolvedValue(snapshot(positioned(ORIGINS)));
    const dto = await service.resolve(
      row({ talents: blizzardTalents, lastSyncedAt: null }),
    );
    expect(dto?.source).toBe('addon');
    expect(dto?.syncedAt).toBe(CAPTURED.toISOString());
  });

  it('(d) a snapshot with zero nodes → the Blizzard DTO', async () => {
    loadMock.mockResolvedValue(snapshot([]));
    const dto = await service.resolve(
      row({ talents: blizzardTalents, lastSyncedAt: OLDER }),
    );
    expect(dto?.source).toBe('blizzard');
  });

  it('only the addon present (no stored talents) → the addon DTO', async () => {
    loadMock.mockResolvedValue(snapshot(positioned(ORIGINS)));
    const dto = await service.resolve(row({ lastSyncedAt: NEWER }));
    expect(dto?.source).toBe('addon');
  });

  it('a non-Forever / unknown-variant row never converts stored talents', async () => {
    loadMock.mockResolvedValue(null);
    const stored = { talents: blizzardTalents, lastSyncedAt: OLDER };
    expect(
      await service.resolve(row({ ...stored, gameVariant: 'classic_era' })),
    ).toBeUndefined();
    expect(
      await service.resolve(row({ ...stored, gameVariant: null })),
    ).toBeUndefined();
  });
});
