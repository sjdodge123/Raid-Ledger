/**
 * Demo event plans + admin game-time installer integration tests (ROK-2350).
 *
 * The demo install must seed one event plan per Plans-tab state (draft,
 * polling, cancelled) under fixed ids, plus a fixed set of game-time blocks
 * for the admin who runs the install ONLY, and the demo clear must remove
 * both — without touching any other admin's grid.
 */
import { and, eq, inArray } from 'drizzle-orm';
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
  installDemoEventPlans,
} from './demo-data-install-plans.helpers';
import { adminGameTimeSlotKeys } from './demo-data-install-admin-gametime.helpers';

const ORIGINAL_DEMO_MODE = process.env.DEMO_MODE;
const POLLING_PLAN_ID = 'de302350-0000-4000-8000-000000000002';
const DAY_MS = 24 * 60 * 60 * 1000;

interface Harness {
  app: () => TestApp;
  /** Install as `installerId` (undefined = no request user). */
  install: (installerId: number | undefined) => Promise<void>;
  clear: () => Promise<void>;
}

function useHarness(): Harness {
  let testApp: TestApp | undefined;
  const app = (): TestApp => {
    if (!testApp) throw new Error('test app not started');
    return testApp;
  };
  beforeAll(async () => {
    testApp = await getTestApp();
  });
  afterAll(() => {
    if (ORIGINAL_DEMO_MODE === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = ORIGINAL_DEMO_MODE;
  });
  afterEach(async () => {
    const t = app();
    t.seed = await truncateAllTables(t.db);
    await loginAsAdmin(t.request, t.seed);
  });
  const install = async (installerId: number | undefined) => {
    process.env.DEMO_MODE = 'true';
    await app().app.get(SettingsService).setDemoMode(true);
    const svc = app().app.get(DemoDataService);
    const result = await svc.installDemoData(installerId);
    expect(result.success).toBe(true);
  };
  const clear = async () => {
    const result = await app().app.get(DemoDataService).clearDemoData();
    expect(result.success).toBe(true);
  };
  return { app, install, clear };
}

async function demoPlans(app: TestApp) {
  return app.db
    .select()
    .from(schema.eventPlans)
    .where(inArray(schema.eventPlans.id, [...DEMO_EVENT_PLAN_IDS]));
}

/** A user's game-time slots as sorted "day:hour" keys. */
async function slotKeysOf(app: TestApp, userId: number): Promise<string[]> {
  const rows = await app.db
    .select()
    .from(schema.gameTimeTemplates)
    .where(eq(schema.gameTimeTemplates.userId, userId));
  return rows.map((r) => `${r.dayOfWeek}:${r.startHour}`).sort();
}

const seededKeys = () => [...adminGameTimeSlotKeys()].sort();

/** Insert a second, non-installing admin; returns its id. */
async function insertAdmin(app: TestApp, name: string): Promise<number> {
  const [row] = await app.db
    .insert(schema.users)
    .values({
      discordId: `local:${name}@test.local`,
      username: name,
      role: 'admin',
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error(`insert admin ${name} returned no row`);
  return row.id;
}

async function addSlots(app: TestApp, userId: number, keys: string[]) {
  await app.db.insert(schema.gameTimeTemplates).values(
    keys.map((k) => {
      const [day, hour] = k.split(':').map(Number);
      return { userId, dayOfWeek: day ?? 0, startHour: hour ?? 0 };
    }),
  );
}

async function removeSlot(app: TestApp, userId: number, key: string) {
  const [day, hour] = key.split(':').map(Number);
  await app.db
    .delete(schema.gameTimeTemplates)
    .where(
      and(
        eq(schema.gameTimeTemplates.userId, userId),
        eq(schema.gameTimeTemplates.dayOfWeek, day ?? -1),
        eq(schema.gameTimeTemplates.startHour, hour ?? -1),
      ),
    );
}

function describeDemoPlans() {
  const h = useHarness();

  it('install seeds one plan per state under the fixed ids and titles', async () => {
    await h.install(h.app().seed.adminUser.id);
    const plans = await demoPlans(h.app());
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

  it('the polling plan stays open ~30 days and its results read as no votes', async () => {
    await h.install(h.app().seed.adminUser.id);
    const polling = (await demoPlans(h.app())).find(
      (p) => p.id === POLLING_PLAN_ID,
    );
    const endsInMs = (polling?.pollEndsAt?.getTime() ?? 0) - Date.now();
    expect(endsInMs).toBeGreaterThan(29 * DAY_MS);
    const t = h.app();
    const token = await loginAsAdmin(t.request, t.seed);
    const res = await t.request
      .get(`/event-plans/${POLLING_PLAN_ID}/poll-results`)
      .set('Authorization', `Bearer ${token}`);
    expect({
      status: res.status,
      voters: res.body.totalRegisteredVoters,
    }).toEqual({ status: 200, voters: 0 });
  }, 120_000);

  it('clear removes the demo plans', async () => {
    await h.install(h.app().seed.adminUser.id);
    await h.clear();
    expect(await demoPlans(h.app())).toEqual([]);
  }, 120_000);
}

function describeDemoPlanReinstall() {
  const h = useHarness();

  it('a re-install restores a plan that changed state since', async () => {
    await h.install(h.app().seed.adminUser.id);
    const t = h.app();
    await t.db
      .update(schema.eventPlans)
      .set({
        status: 'cancelled',
        pollMessageId: 'msg-1',
        pollChannelId: 'c-1',
      })
      .where(eq(schema.eventPlans.id, POLLING_PLAN_ID));
    const creator = (await demoPlans(t))[0];
    if (!creator) throw new Error('no demo plan to read the creator from');
    await installDemoEventPlans(t.db, creator.creatorId, creator.gameId, {
      removePollCloseJob: () => Promise.resolve(),
    });
    const polling = (await demoPlans(t)).find((p) => p.id === POLLING_PLAN_ID);
    expect(polling).toMatchObject({
      status: 'polling',
      pollMessageId: null,
      pollChannelId: null,
    });
  }, 120_000);
}

function describeAdminGameTime() {
  const h = useHarness();
  const installerId = () => h.app().seed.adminUser.id;

  it('install gives only the installing admin the fixed blocks', async () => {
    const other = await insertAdmin(h.app(), 'other-admin');
    await h.install(installerId());
    expect(await slotKeysOf(h.app(), installerId())).toEqual(seededKeys());
    expect(await slotKeysOf(h.app(), other)).toEqual([]);
  }, 120_000);

  it('with no request user, install falls back to the admin@local admin', async () => {
    const t = h.app();
    const bootstrap = await insertAdmin(t, 'bootstrap-admin');
    await t.db
      .insert(schema.localCredentials)
      .values({ email: 'admin@local', passwordHash: 'x', userId: bootstrap });
    await h.install(undefined);
    expect(await slotKeysOf(t, bootstrap)).toEqual(seededKeys());
    expect(await slotKeysOf(t, installerId())).toEqual([]);
  }, 120_000);

  it('install leaves an installer who already has game time untouched', async () => {
    await addSlots(h.app(), installerId(), ['3:7']);
    await h.install(installerId());
    expect(await slotKeysOf(h.app(), installerId())).toEqual(['3:7']);
  }, 120_000);

  it('a non-installer admin with a subset grid keeps it; the installer grid is cleared', async () => {
    const t = h.app();
    const other = await insertAdmin(t, 'other-admin');
    const subset = seededKeys().slice(0, 3);
    await addSlots(t, other, subset);
    await h.install(installerId());
    await h.clear();
    expect(await slotKeysOf(t, other)).toEqual([...subset].sort());
    expect(await slotKeysOf(t, installerId())).toEqual([]);
  }, 120_000);

  it('clear keeps the installer grid once they added their own slot', async () => {
    await h.install(installerId());
    await addSlots(h.app(), installerId(), ['3:7']);
    await h.clear();
    const keys = await slotKeysOf(h.app(), installerId());
    expect(keys).toContain('3:7');
    expect(keys).toHaveLength(adminGameTimeSlotKeys().length + 1);
  }, 120_000);

  it('clear keeps the installer grid once they removed a seeded slot', async () => {
    await h.install(installerId());
    await removeSlot(h.app(), installerId(), seededKeys()[0] ?? '0:0');
    await h.clear();
    expect(await slotKeysOf(h.app(), installerId())).toHaveLength(
      adminGameTimeSlotKeys().length - 1,
    );
  }, 120_000);
}

describe('Demo event plans (integration, ROK-2350)', () => describeDemoPlans());
describe('Demo event plans re-install (integration, ROK-2350)', () =>
  describeDemoPlanReinstall());
describe('Demo admin game time (integration, ROK-2350)', () =>
  describeAdminGameTime());
