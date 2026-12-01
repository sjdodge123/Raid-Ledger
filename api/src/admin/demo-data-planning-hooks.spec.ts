/**
 * ROK-2350 Codex P2s: the demo planning seeds keep two things outside the
 * DB in step with the rows they write —
 *  1. each fixed-id demo plan's pending BullMQ poll-close job is removed
 *     BEFORE the plan is deleted (clear) or re-seeded (install), so an old
 *     job cannot expire the re-seeded plan;
 *  2. the game-time composite-view cache is invalidated for every admin
 *     whose grid install seeds or clear removes.
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import {
  DEMO_EVENT_PLAN_IDS,
  deleteDemoEventPlans,
  installDemoEventPlans,
} from './demo-data-install-plans.helpers';
import {
  adminGameTimeSlots,
  clearAdminGameTime,
  installAdminGameTime,
  type SeedSettings,
} from './demo-data-install-admin-gametime.helpers';

type Db = PostgresJsDatabase<typeof schema>;
const asDb = (m: MockDb): Db => m as unknown as Db;

function mockSettings(stored: string | null): SeedSettings {
  return {
    get: jest.fn().mockResolvedValue(stored),
    set: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  };
}

/** Records job removals and the DB write in the order they happened. */
function orderedHooks(db: MockDb, write: 'delete' | 'insert') {
  const order: string[] = [];
  db[write].mockImplementation(() => {
    order.push(write);
    return db;
  });
  const removePollCloseJob = jest.fn((planId: string) => {
    order.push(`job:${planId}`);
    return Promise.resolve();
  });
  return { order, removePollCloseJob };
}

const jobsThen = (write: string) => [
  ...DEMO_EVENT_PLAN_IDS.map((id) => `job:${id}`),
  write,
];

describe('demo plans drop their poll-close jobs (ROK-2350)', () => {
  it('clear removes every fixed plan job before deleting the rows', async () => {
    const db = createDrizzleMock();
    const hooks = orderedHooks(db, 'delete');
    await deleteDemoEventPlans(asDb(db), hooks);
    expect(hooks.order).toEqual(jobsThen('delete'));
  });

  it('install removes every fixed plan job before re-seeding the rows', async () => {
    const db = createDrizzleMock();
    db.returning.mockResolvedValue(DEMO_EVENT_PLAN_IDS.map((id) => ({ id })));
    const hooks = orderedHooks(db, 'insert');
    await installDemoEventPlans(asDb(db), 1, null, hooks);
    expect(hooks.order).toEqual(jobsThen('insert'));
  });
});

describe('demo admin game time invalidates the cache (ROK-2350)', () => {
  it('install invalidates the installer once their grid is seeded', async () => {
    const db = createDrizzleMock();
    db.where.mockResolvedValueOnce([]); // installer's grid is empty
    db.returning.mockResolvedValue([{ id: 1 }]);
    const invalidate = jest.fn();
    await installAdminGameTime(asDb(db), mockSettings(null), 7, invalidate);
    expect(invalidate.mock.calls).toEqual([[7]]);
  });

  it('install leaves the cache alone when nothing was seeded', async () => {
    const db = createDrizzleMock();
    db.where.mockResolvedValueOnce([{ dayOfWeek: 1, startHour: 9 }]);
    const invalidate = jest.fn();
    await installAdminGameTime(asDb(db), mockSettings(null), 7, invalidate);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('clear invalidates exactly the users whose seeded grid it removed', async () => {
    const db = createDrizzleMock();
    db.where
      .mockResolvedValueOnce(adminGameTimeSlots()) // user 7: still seeded
      .mockResolvedValueOnce(undefined) // user 7: delete
      .mockResolvedValueOnce([{ dayOfWeek: 1, startHour: 9 }]); // user 9: own grid
    const invalidate = jest.fn();
    await clearAdminGameTime(asDb(db), mockSettings('[7,9]'), invalidate);
    expect(invalidate.mock.calls).toEqual([[7]]);
  });
});
