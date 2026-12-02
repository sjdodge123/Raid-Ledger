/**
 * ROK-2331 — the creator of an event can convert their LFG group into it.
 *
 * `POST /events` signs the creator up; the post-commit `signup.created`
 * listener then clears the creator's hand, so `POST /lfg/:gameId/convert`
 * used to 403 them as a bystander. Operator ruling: a `cleared` hand whose
 * holder is a member (signed up / tentative) of the TARGET event may convert
 * the live group; a cleared hand with no membership is still a 403.
 */
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, asc, eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { EXTENSION_POINTS } from '../plugins/plugin-host/extension-points';
import type {
  LfgGroupDescriptor,
  LfgGroupingAdapter,
} from '../plugins/plugin-host/lfg-grouping.adapter';
import { PluginRegistryService } from '../plugins/plugin-host/plugin-registry.service';
import { LfgSignupListener } from './lfg-signup.listener';
import { LFG_EVENTS } from './lfg.constants';
import { listConvertedGroupMembers } from './lfg-provenance.helpers';
import { convertGroupLocked } from './lfg-convert-scoped.helpers';
import {
  createGame,
  createMembers,
  readIntent,
  type LfgMember,
} from './lfg.integration.spec-helpers';
import { createFutureEvent } from '../events/signups.integration.spec-helpers';

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await getTestApp();
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

/** Raise a hand; a keyed hand carries the detail §3.3 requires. */
async function raiseHand(
  m: LfgMember,
  gameId: number,
  groupKey?: string,
): Promise<void> {
  const keyed = groupKey ? { groupKey, handDetail: { roles: ['dps'] } } : {};
  const res = await testApp.request
    .post('/lfg')
    .set('Authorization', `Bearer ${m.token}`)
    .send({ gameId, ...keyed });
  expect(res.status).toBe(201);
}

function convert(
  m: LfgMember,
  gameId: number,
  eventId: number,
  group?: string,
) {
  return testApp.request
    .post(`/lfg/${gameId}/convert`)
    .query(group === undefined ? {} : { group })
    .set('Authorization', `Bearer ${m.token}`)
    .send({ eventId });
}

/**
 * The member creates the event, then the signup listener is replayed and
 * AWAITED so their hand is deterministically `cleared` before the convert.
 */
async function createEventAsMember(
  m: LfgMember,
  gameId: number,
): Promise<number> {
  const eventId = await createFutureEvent(testApp, m.token, { gameId });
  const listener = testApp.app.get(LfgSignupListener);
  await listener.onSignupCreated({
    eventId,
    userId: m.userId,
    action: 'signup_created',
  });
  expect((await readIntent(testApp, m.userId, gameId))?.status).toBe('cleared');
  return eventId;
}

async function statusOf(userId: number, gameId: number): Promise<unknown> {
  return (await readIntent(testApp, userId, gameId))?.status;
}

describe('POST /lfg/:gameId/convert by the event creator (ROK-2331)', () => {
  it('a member who created the event converts the other live members into it', async () => {
    const [a, b, c] = await createMembers(testApp, 'alpha', 'bravo', 'charlie');
    const game = await createGame(testApp, 'Creator Convert Game');
    await raiseHand(a, game.id);
    await raiseHand(b, game.id);
    await raiseHand(c, game.id);
    const eventId = await createEventAsMember(a, game.id);

    const res = await convert(a, game.id, eventId);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ converted: 2 });
    for (const m of [b, c]) {
      const row = await readIntent(testApp, m.userId, game.id);
      expect([row?.status, row?.converted_to_event_id]).toEqual([
        'converted',
        eventId,
      ]);
    }
  });

  it('still 403s a cleared hand whose holder is not a member of the event', async () => {
    const [a, b] = await createMembers(testApp, 'alpha', 'bravo');
    const game = await createGame(testApp, 'Withdrawn Convert Game');
    await raiseHand(a, game.id);
    await raiseHand(b, game.id);
    const withdraw = await testApp.request
      .delete(`/lfg/${game.id}`)
      .set('Authorization', `Bearer ${a.token}`);
    expect(withdraw.status).toBe(204);
    expect(await statusOf(a.userId, game.id)).toBe('cleared');
    const eventId = await createFutureEvent(testApp, adminToken, {
      gameId: game.id,
    });

    const res = await convert(a, game.id, eventId);

    expect(res.status).toBe(403);
    expect(await statusOf(b.userId, game.id)).toBe('active');
  });

  it('403s the creator once they have declined their own event', async () => {
    const [a, b] = await createMembers(testApp, 'alpha', 'bravo');
    const game = await createGame(testApp, 'Declined Convert Game');
    await raiseHand(a, game.id);
    await raiseHand(b, game.id);
    const eventId = await createEventAsMember(a, game.id);
    await testApp.db
      .update(schema.eventSignups)
      .set({ status: 'declined' })
      .where(
        and(
          eq(schema.eventSignups.eventId, eventId),
          eq(schema.eventSignups.userId, a.userId),
        ),
      );

    const res = await convert(a, game.id, eventId);

    expect(res.status).toBe(403);
    expect(await statusOf(b.userId, game.id)).toBe('active');
  });
});

describe('repeat convert by the event creator (ROK-2331 f2331 MAJOR-1)', () => {
  it('a second convert is a retry: a hand raised since stays live', async () => {
    const [a, b, c, d] = await createMembers(
      testApp,
      'repalpha',
      'repbravo',
      'repcharlie',
      'repdelta',
    );
    const game = await createGame(testApp, 'Repeat Convert Game');
    for (const m of [a, b, c]) await raiseHand(m, game.id);
    const eventId = await createEventAsMember(a, game.id);
    const first = await convert(a, game.id, eventId);
    expect([first.status, first.body]).toEqual([201, { converted: 2 }]);
    const own = await readIntent(testApp, a.userId, game.id);
    expect([own?.status, own?.converted_to_event_id]).toEqual([
      'converted',
      eventId,
    ]);
    await raiseHand(d, game.id);

    const again = await convert(a, game.id, eventId);

    expect([again.status, again.body]).toEqual([201, { converted: 0 }]);
    expect(await statusOf(d.userId, game.id)).toBe('active');
  });
});

/** Every row of `userId` on the game, oldest first. */
async function rowsOf(userId: number, gameId: number) {
  const t = schema.lfgIntents;
  return testApp.db
    .select({ id: t.id, status: t.status, eventId: t.convertedToEventId })
    .from(t)
    .where(and(eq(t.userId, userId), eq(t.gameId, gameId)))
    .orderBy(asc(t.id));
}

/** GROUP_CHANGED `converted` payloads seen by a spy on the app's emitter. */
function convertedEmits(emit: jest.SpyInstance): unknown[] {
  return emit.mock.calls
    .filter(([name]) => name === LFG_EVENTS.GROUP_CHANGED)
    .map(([, payload]: unknown[]) => payload)
    .filter((p) => (p as { reason?: unknown }).reason === 'converted');
}

describe('creator convert edge cases (ROK-2331 f2331b)', () => {
  // P2-3: the creator was the only hand left, so claiming it IS the whole
  // conversion — the forum card must hear GROUP_CHANGED; a retry stays silent.
  it('a claim-only convert announces GROUP_CHANGED; its retry does not', async () => {
    const [a] = await createMembers(testApp, 'solalpha');
    const game = await createGame(testApp, 'Solo Convert Game');
    await raiseHand(a, game.id);
    const eventId = await createEventAsMember(a, game.id);
    const emit = jest.spyOn(testApp.app.get(EventEmitter2), 'emit');
    try {
      const first = await convert(a, game.id, eventId);
      expect([first.status, first.body]).toEqual([201, { converted: 0 }]);
      expect(convertedEmits(emit)).toEqual([
        expect.objectContaining({ gameId: game.id, eventId }),
      ]);
      emit.mockClear();
      const again = await convert(a, game.id, eventId);
      expect([again.status, again.body]).toEqual([201, { converted: 0 }]);
      expect(convertedEmits(emit)).toEqual([]);
    } finally {
      emit.mockRestore();
    }
  });

  // P2-2: withdraw + re-raise leaves TWO unexpired cleared rows; only the
  // newest is claimed, so the converted roster lists the creator once.
  it('a creator with two cleared hands is on the converted roster once', async () => {
    const [a, b] = await createMembers(testApp, 'twoalpha', 'twobravo');
    const game = await createGame(testApp, 'Two Cleared Game');
    await raiseHand(a, game.id);
    const withdraw = await testApp.request
      .delete(`/lfg/${game.id}`)
      .set('Authorization', `Bearer ${a.token}`);
    expect(withdraw.status).toBe(204);
    await raiseHand(a, game.id);
    await raiseHand(b, game.id);
    const eventId = await createEventAsMember(a, game.id);

    const res = await convert(a, game.id, eventId);

    expect([res.status, res.body]).toEqual([201, { converted: 1 }]);
    expect(await rowsOf(a.userId, game.id)).toEqual([
      expect.objectContaining({ status: 'cleared', eventId: null }),
      expect.objectContaining({ status: 'converted', eventId }),
    ]);
    const roster = await listConvertedGroupMembers(testApp.db, game.id, {
      eventId,
    });
    expect(roster.map((m) => m.userId).sort()).toEqual(
      [a.userId, b.userId].sort(),
    );
  });
});

describe('a hand re-raised before the convert lock (ROK-2331 f2331c)', () => {
  // The creator's signup cleared their hand, then they raised a new one. Run
  // the locked convert directly with either pre-check verdict: 'event-member'
  // is the race (re-raised after authorizeConvert, before the lock), 'member'
  // pins the claim's already-converted guard on the ordinary path. Either way
  // the live hand converts, the cleared row stays put, the roster lists once.
  it.each(['event-member', 'member'] as const)(
    "a '%s' caller holding a cleared and a live hand converts one row",
    async (role) => {
      const [a, b] = await createMembers(testApp, 'rraisealpha', 'rraisebravo');
      const game = await createGame(testApp, 'Reraise Convert Game');
      await raiseHand(a, game.id);
      await raiseHand(b, game.id);
      const eventId = await createEventAsMember(a, game.id);
      await raiseHand(a, game.id);

      const outcome = await convertGroupLocked(
        testApp.db,
        game.id,
        { eventId },
        null,
        { userId: a.userId, role },
      );

      expect(outcome).toEqual({ converted: 2, claimed: false });
      expect(await rowsOf(a.userId, game.id)).toEqual([
        expect.objectContaining({ status: 'cleared', eventId: null }),
        expect.objectContaining({ status: 'converted', eventId }),
      ]);
      const roster = await listConvertedGroupMembers(testApp.db, game.id, {
        eventId,
      });
      expect(roster.map((m) => m.userId).sort()).toEqual(
        [a.userId, b.userId].sort(),
      );
    },
  );
});

const OWNER = 'blizzard';
const SLUG = 'rok2331-creator-convert-keyed';
const CATALOGUE: LfgGroupDescriptor[] = [1, 2].map((n) => ({
  key: `dungeon:${n}`,
  label: `Dungeon ${n}`,
  kind: 'dungeon',
  size: 5,
}));

/** Stub adapter (same shape as `lfg-groups.integration.spec.ts`). */
const stubAdapter: LfgGroupingAdapter = {
  behaviourId: 'rok2331-spec-grouping',
  listGroups: () => Promise.resolve(CATALOGUE),
  describeGroup: (_ctx, key) =>
    Promise.resolve(CATALOGUE.find((g) => g.key === key) ?? null),
  saveHandDetail: () => Promise.resolve(),
  readMemberDetails: () => Promise.resolve(new Map()),
  buildLockInPatch: () => Promise.resolve({ carryover: new Map() }),
  buildCarryover: () => Promise.resolve(new Map()),
};

async function activeRowsIn(gameId: number, groupKey: string): Promise<number> {
  const t = schema.lfgIntents;
  const rows = await testApp.db
    .select({ id: t.id })
    .from(t)
    .where(
      and(
        eq(t.gameId, gameId),
        eq(t.groupKey, groupKey),
        eq(t.status, 'active'),
      ),
    );
  return rows.length;
}

describe('creator convert in a keyed group (ROK-2331 f2331 + ROK-2352)', () => {
  beforeEach(async () => {
    const registry = testApp.app.get(PluginRegistryService);
    await registry.ensureInstalled(OWNER);
    await registry.activate(OWNER);
    registry.registerAdapter(EXTENSION_POINTS.LFG_GROUPING, SLUG, stubAdapter, {
      ownerPluginId: OWNER,
    });
  });

  it('a cleared hand in dungeon:1 converts dungeon:1 only, and 403s dungeon:2', async () => {
    const [a, b, c] = await createMembers(
      testApp,
      'keyalpha',
      'keybravo',
      'keycharlie',
    );
    const game = await createGame(testApp, 'Keyed Convert', { slug: SLUG });
    await raiseHand(a, game.id, 'dungeon:1');
    await raiseHand(b, game.id, 'dungeon:1');
    await raiseHand(c, game.id, 'dungeon:2');
    const eventId = await createEventAsMember(a, game.id);

    const other = await convert(a, game.id, eventId, 'dungeon:2');
    expect(other.status).toBe(403);
    expect(await activeRowsIn(game.id, 'dungeon:2')).toBe(1);

    const own = await convert(a, game.id, eventId, 'dungeon:1');
    expect([own.status, own.body]).toEqual([201, { converted: 1 }]);
    // f2331b NIT-1: the creator's own cleared hand is claimed into the event
    // (before f2331 it stayed `cleared`, so this line is the red-to-green).
    const mine = await readIntent(testApp, a.userId, game.id);
    expect([mine?.status, mine?.converted_to_event_id]).toEqual([
      'converted',
      eventId,
    ]);
    expect(await activeRowsIn(game.id, 'dungeon:1')).toBe(0);
    expect(await activeRowsIn(game.id, 'dungeon:2')).toBe(1);
  });
});
