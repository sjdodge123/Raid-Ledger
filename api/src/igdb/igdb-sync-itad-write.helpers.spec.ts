/**
 * ROK-2383 #14: ITAD enrichment skips the UPDATE when the locked row already
 * holds every value it would write — the 6-hourly sync used to rewrite every
 * Steam-linked game row. Driven through `enrichSyncedGamesWithItad`.
 */
import { enrichSyncedGamesWithItad } from './igdb-sync.helpers';
import type { ItadGame, ItadGameInfo } from '../itad/itad.constants';

interface LockedRow {
  itadGameId: string | null;
  itadBoxartUrl: string | null;
  itadTags: string[] | null;
  earlyAccess: boolean;
}

/** Mock DB: one Steam-linked game (id 7), no other itad id owner, `locked` under FOR UPDATE. */
function createMockDb(locked: LockedRow[]) {
  const updateWhere = jest.fn().mockResolvedValue(undefined);
  const updateSet = jest.fn().mockReturnValue({ where: updateWhere });
  const update = jest.fn().mockReturnValue({ set: updateSet });
  const selectWhere = jest
    .fn()
    .mockResolvedValueOnce([{ id: 7, steamAppId: 4242 }])
    .mockResolvedValue([]);
  const select = jest.fn().mockReturnValue({
    from: jest.fn().mockReturnValue({ where: selectWhere }),
  });
  const lockedFor = jest.fn().mockResolvedValue(locked);
  const txSelect = jest.fn().mockReturnValue({
    from: jest.fn().mockReturnValue({
      where: jest.fn().mockReturnValue({ for: lockedFor }),
    }),
  });
  const tx = { select: txSelect, update };
  const transaction = jest.fn((cb: (t: typeof tx) => Promise<unknown>) =>
    cb(tx),
  );
  return { db: { select, transaction }, update, updateSet, txSelect };
}

const ITAD_GAME: ItadGame = {
  id: 'itad-uuid-7',
  slug: 'game-7',
  title: 'Game 7',
  type: 'game',
  mature: false,
  assets: { boxart: 'https://cdn.itad.com/7.jpg' },
};

function info(tags: string[], earlyAccess = false): ItadGameInfo {
  return { ...ITAD_GAME, tags, earlyAccess };
}

/** The row exactly as the enrichment would write it for `info(['rpg','co-op'])`. */
const STORED: LockedRow = {
  itadGameId: 'itad-uuid-7',
  itadBoxartUrl: 'https://cdn.itad.com/7.jpg',
  itadTags: ['rpg', 'co-op'],
  earlyAccess: false,
};

async function run(locked: LockedRow[], gameInfo: () => Promise<ItadGameInfo>) {
  const mock = createMockDb(locked);
  const changed: number[] = [];
  const enriched = await enrichSyncedGamesWithItad(
    mock.db as never,
    () => Promise.resolve(ITAD_GAME),
    gameInfo,
    (id) => changed.push(id),
  );
  return { ...mock, enriched, changed };
}

describe('ITAD enrichment write (ROK-2383 #14)', () => {
  it('skips the UPDATE, the count and onGameChanged when the row already matches', async () => {
    const r = await run([STORED], () =>
      Promise.resolve(info(['rpg', 'co-op'])),
    );
    expect(r.update).not.toHaveBeenCalled();
    expect(r.enriched).toBe(0);
    expect(r.changed).toEqual([]);
  });

  it('locks every column the write sets, not only itad_tags', async () => {
    const r = await run([STORED], () =>
      Promise.resolve(info(['rpg', 'co-op'])),
    );
    const columns = Object.keys(r.txSelect.mock.calls[0]?.[0] ?? {}).sort();
    expect(columns).toEqual(
      ['earlyAccess', 'itadBoxartUrl', 'itadGameId', 'itadTags'].sort(),
    );
  });

  it('writes and counts a changed boxart without firing onGameChanged', async () => {
    const r = await run([{ ...STORED, itadBoxartUrl: 'https://old.jpg' }], () =>
      Promise.resolve(info(['rpg', 'co-op'])),
    );
    expect(r.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ itadBoxartUrl: 'https://cdn.itad.com/7.jpg' }),
    );
    expect(r.enriched).toBe(1);
    expect(r.changed).toEqual([]);
  });

  it('writes a changed earlyAccess', async () => {
    const r = await run([STORED], () =>
      Promise.resolve(info(['rpg', 'co-op'], true)),
    );
    expect(r.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ earlyAccess: true }),
    );
    expect(r.enriched).toBe(1);
  });

  it('reports tagsChanged (fires onGameChanged) when the tags changed', async () => {
    const r = await run([STORED], () =>
      Promise.resolve(info(['rpg', 'co-op', 'survival'])),
    );
    expect(r.update).toHaveBeenCalledTimes(1);
    expect(r.enriched).toBe(1);
    expect(r.changed).toEqual([7]);
  });

  it('still writes a tag reorder (exact compare) but does not call it a tag change', async () => {
    const r = await run([STORED], () =>
      Promise.resolve(info(['co-op', 'rpg'])),
    );
    expect(r.update).toHaveBeenCalledTimes(1);
    expect(r.enriched).toBe(1);
    expect(r.changed).toEqual([]);
  });

  it('treats an unavailable info call as unchanged when id + boxart match', async () => {
    const r = await run([STORED], () => Promise.reject(new Error('429')));
    expect(r.update).not.toHaveBeenCalled();
    expect(r.enriched).toBe(0);
  });

  it('writes when the locked row is missing (any doubt counts as changed)', async () => {
    const r = await run([], () => Promise.resolve(info(['rpg', 'co-op'])));
    expect(r.update).toHaveBeenCalledTimes(1);
  });

  it('writes when the stored tags are null and the new list is empty', async () => {
    const r = await run([{ ...STORED, itadTags: null }], () =>
      Promise.resolve(info([])),
    );
    expect(r.update).toHaveBeenCalledTimes(1);
  });
});
