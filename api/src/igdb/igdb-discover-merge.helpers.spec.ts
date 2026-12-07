/**
 * ROK-2426 — the AI-curated discover rows are AI plugin data: while the plugin
 * is off `buildDiscoverRows` neither loads nor returns them. The real-DB proof
 * through `GET /games/discover` is `igdb-discover-dynamic.integration.spec.ts`.
 */
import type { GameDiscoverRowDto } from '@raid-ledger/contract';
import { buildDiscoverRows } from './igdb-discover-merge.helpers';
import { loadApprovedDynamicRows } from '../plugins/ai/discovery-categories/discovery-categories.discover.helpers';
import { dispatchDiscoverRow } from './igdb-discover-dispatch.helpers';
import type { DiscoverCategory } from './igdb-discover.helpers';

jest.mock(
  '../plugins/ai/discovery-categories/discovery-categories.discover.helpers',
  () => ({ loadApprovedDynamicRows: jest.fn() }),
);
jest.mock('./igdb-discover-dispatch.helpers', () => ({
  dispatchDiscoverRow: jest.fn(),
}));

const loadDynamic = jest.mocked(loadApprovedDynamicRows);
const dispatch = jest.mocked(dispatchDiscoverRow);

function row(category: string): GameDiscoverRowDto {
  return { category, slug: category, games: [{ id: 1 }] } as never;
}

const CATEGORIES: DiscoverCategory[] = [{ category: 'Static', slug: 'static' }];

describe('buildDiscoverRows AI-curated rows (ROK-2426)', () => {
  beforeEach(() => {
    loadDynamic.mockReset().mockResolvedValue([row('AI Curated')]);
    dispatch.mockReset().mockResolvedValue(row('Static'));
  });

  it('AI plugin off: only the static rows, and the curated rows are never loaded', async () => {
    const rows = await buildDiscoverRows(
      CATEGORIES,
      {} as never,
      {} as never,
      60,
      false,
    );
    expect({
      categories: rows.map((r) => r.category),
      loads: loadDynamic.mock.calls.length,
    }).toEqual({ categories: ['Static'], loads: 0 });
  });

  it('AI plugin on: the curated rows come first, then the static rows', async () => {
    const rows = await buildDiscoverRows(
      CATEGORIES,
      {} as never,
      {} as never,
      60,
      true,
    );
    expect(rows.map((r) => r.category)).toEqual(['AI Curated', 'Static']);
  });
});
