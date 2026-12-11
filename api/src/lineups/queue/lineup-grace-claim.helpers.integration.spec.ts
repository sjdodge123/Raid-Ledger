/**
 * ROK-2454 (TECH-DEBT 4736): the grace worker's failure path releases only the
 * claim it captured — against real Postgres, so the compare-and-clear's
 * timestamp equality is the database's, not a mock's.
 */
import { randomUUID } from 'crypto';
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import { truncateAllTables } from '../../common/testing/integration-helpers';
import { nonEmpty } from '../../common/testing/narrow';
import * as schema from '../../drizzle/schema';
import { releaseGraceClaim } from './lineup-grace-claim.helpers';

let testApp: TestApp;

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

const l = schema.communityLineups;

async function seedClaimed(at: Date): Promise<number> {
  const [row] = nonEmpty(
    await testApp.db
      .insert(l)
      .values({
        title: 'grace-claim',
        status: 'voting',
        createdBy: testApp.seed.adminUser.id,
        publicSlug: randomUUID().replace(/-/g, '').slice(0, 16),
        pendingAdvanceAt: at,
      })
      .returning({ id: l.id }),
    'lineup',
  );
  return row.id;
}

async function claimOf(id: number): Promise<number | null> {
  const [row] = await testApp.db
    .select({ at: l.pendingAdvanceAt })
    .from(l)
    .where(eq(l.id, id));
  return row?.at?.getTime() ?? null;
}

describe('releaseGraceClaim (integration, ROK-2454)', () => {
  const claimA = new Date(Date.now() + 60_000);
  const claimB = new Date(claimA.getTime() + 250);

  it('a worker failing on stale claim A keeps newer claim B and its job', async () => {
    const id = await seedClaimed(claimB);
    const queue = { cancelGraceAdvance: jest.fn() };
    await releaseGraceClaim(testApp.db, queue, {
      id,
      pendingAdvanceAt: claimA,
    });
    expect({
      claim: await claimOf(id),
      cancels: queue.cancelGraceAdvance.mock.calls.length,
    }).toEqual({ claim: claimB.getTime(), cancels: 0 });
  });

  it('a worker failing on the live claim clears it and cancels no queued job', async () => {
    const id = await seedClaimed(claimA);
    const queue = { cancelGraceAdvance: jest.fn() };
    await releaseGraceClaim(testApp.db, queue, {
      id,
      pendingAdvanceAt: new Date(claimA.getTime()),
    });
    expect({
      claim: await claimOf(id),
      cancels: queue.cancelGraceAdvance.mock.calls,
    }).toEqual({ claim: null, cancels: [] });
  });
});
