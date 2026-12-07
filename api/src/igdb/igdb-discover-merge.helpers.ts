import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type Redis from 'ioredis';
import type { GameDiscoverRowDto } from '@raid-ledger/contract';
import * as schema from '../drizzle/schema';
import { loadApprovedDynamicRows } from '../plugins/ai/discovery-categories/discovery-categories.discover.helpers';
import { dispatchDiscoverRow } from './igdb-discover-dispatch.helpers';
import type { DiscoverCategory } from './igdb-discover.helpers';

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Merge static IGDB-driven rows with the approved dynamic rows from ROK-567.
 * Dynamic (admin-curated, weekly-LLM-proposed) rows are prepended so they
 * surface at the top of the Games page as a distinct "curated" section.
 *
 * `includeDynamic` is the AI plugin's active state: the curated rows are AI
 * plugin data, so they are left out (not deleted) while it is off (ROK-2426).
 * They are never cached, so re-activating shows them on the next request.
 */
export async function buildDiscoverRows(
  categories: DiscoverCategory[],
  db: Db,
  redis: Redis,
  cacheTtl: number,
  includeDynamic: boolean,
): Promise<GameDiscoverRowDto[]> {
  const [staticRows, dynamicRows] = await Promise.all([
    Promise.all(
      categories.map((cat) => dispatchDiscoverRow(cat, db, redis, cacheTtl)),
    ),
    includeDynamic ? loadApprovedDynamicRows(db) : [],
  ]);
  return [...dynamicRows, ...staticRows].filter((r) => r.games.length > 0);
}
