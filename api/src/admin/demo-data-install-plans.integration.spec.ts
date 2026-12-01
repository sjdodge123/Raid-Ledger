/**
 * Demo event plans + admin game-time installer integration tests (ROK-2350).
 *
 * The demo install must seed one event plan per Plans-tab state (draft,
 * polling, cancelled) under fixed ids, plus a fixed set of game-time blocks
 * for the env's real admin, and the demo clear must remove both.
 */
import { eq, inArray } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import { SettingsService } from '../settings/settings.service';
import * as schema from '../drizzle/schema';
import { DemoDataService } from './demo-data.service';
import {
  DEMO_EVENT_PLANS,
  DEMO_EVENT_PLAN_IDS,
} from './demo-data-install-plans.helpers';
import { adminGameTimeSlotKeys } from './demo-data-install-admin-gametime.helpers';

const ORIGINAL_DEMO_MODE = process.env.DEMO_MODE;

async function demoPlans(app: TestApp) {
  return app.db
    .select()
    .from(schema.eventPlans)
    .where(inArray(schema.eventPlans.id, [...DEMO_EVENT_PLAN_IDS]));
}

/** The real (non-demo) admin's game-time slots as sorted "day:hour" keys. */
async function adminSlotKeys(app: TestApp): Promise<string[]> {
  const rows = await app.db
    .select()
    .from(schema.gameTimeTemplates)
    .where(eq(schema.gameTimeTemplates.userId, app.seed.adminUser.id));
  return rows.map((r) => `${r.dayOfWeek}:${r.startHour}`).sort();
}

function describePlanningSeeds() {
  let testApp: TestApp;

  async function install(): Promise<void> {
    process.env.DEMO_MODE = 'true';
    await testApp.app.get(SettingsService).setDemoMode(true);
    const result = await testApp.app.get(DemoDataService).installDemoData();
    expect(result.success).toBe(true);
  }

  async function clear(): Promise<void> {
    const result = await testApp.app.get(DemoDataService).clearDemoData();
    expect(result.success).toBe(true);
  }

  beforeAll(async () => {
    testApp = await getTestApp();
  });

  afterAll(() => {
    if (ORIGINAL_DEMO_MODE === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = ORIGINAL_DEMO_MODE;
  });

  afterEach(async () => {
    testApp.seed = await truncateAllTables(testApp.db);
    await loginAsAdmin(testApp.request, testApp.seed);
  });

  it('install seeds one plan per state under the fixed ids and titles', async () => {
    await install();
    const plans = await demoPlans(testApp);
    const byId = new Map(plans.map((p) => [p.id, p]));
    for (const seed of DEMO_EVENT_PLANS) {
      expect({ id: seed.id, row: byId.get(seed.id) }).toMatchObject({
        id: seed.id,
        row: { title: seed.title, status: seed.status },
      });
    }
    expect(plans.map((p) => p.status).sort()).toEqual([
      'cancelled',
      'draft',
      'polling',
    ]);
  }, 120_000);

  it('install gives the real admin the fixed game-time blocks', async () => {
    await install();
    expect(await adminSlotKeys(testApp)).toEqual(
      [...adminGameTimeSlotKeys()].sort(),
    );
  }, 120_000);

  it('install leaves an admin who already has game time untouched', async () => {
    await testApp.db.insert(schema.gameTimeTemplates).values({
      userId: testApp.seed.adminUser.id,
      dayOfWeek: 3,
      startHour: 7,
    });
    await install();
    expect(await adminSlotKeys(testApp)).toEqual(['3:7']);
  }, 120_000);

  it('clear removes the demo plans and the admin seeded blocks', async () => {
    await install();
    await clear();
    expect(await demoPlans(testApp)).toEqual([]);
    expect(await adminSlotKeys(testApp)).toEqual([]);
  }, 120_000);

  it('clear keeps the admin grid once they added their own slot', async () => {
    await install();
    await testApp.db.insert(schema.gameTimeTemplates).values({
      userId: testApp.seed.adminUser.id,
      dayOfWeek: 3,
      startHour: 7,
    });
    await clear();
    const keys = await adminSlotKeys(testApp);
    expect(keys).toContain('3:7');
    expect(keys).toHaveLength(adminGameTimeSlotKeys().length + 1);
  }, 120_000);
}

describe('Demo event plans + admin game time (integration)', () =>
  describePlanningSeeds());
