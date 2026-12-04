/**
 * ROK-2372 — an LFG group converted into a poll, then locked in on the
 * server-built path (`POST /lineups/:id/schedule/:matchId/create-event`,
 * `createLockedInEvent`): the adapter's instance, roster and title win (D5,
 * Q4) and the voters keep their hand roles (D9, Q1). Plugin off → generic
 * roster, no instance (D3). A plain poll is unchanged. The match detail's
 * `lfgGroup` is null for a locked poll, with the plugin off, and for hands on
 * another game than the poll's (D8).
 *
 * A stub `lfg-grouping` adapter owned by `blizzard` is registered on this
 * spec's own game slug (CI has no Blizzard catalogue). It carries roles only,
 * so no characters are seeded.
 */
import { eq, inArray } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../../common/testing/integration-helpers';
import { nonEmpty } from '../../common/testing/narrow';
import * as schema from '../../drizzle/schema';
import { EXTENSION_POINTS } from '../../plugins/plugin-host/extension-points';
import type { LfgGroupingAdapter } from '../../plugins/plugin-host/lfg-grouping.adapter';
import { PluginRegistryService } from '../../plugins/plugin-host/plugin-registry.service';
import {
  createGame,
  createMembers,
} from '../../lfg/lfg.integration.spec-helpers';
import { LineupNotificationService } from '../lineup-notification.service';

const OWNER = 'blizzard';
const SLUG = 'rok2372-lfg-instance-spec';
const GAME_NAME = 'LFG Instance Spec';
const SLOT = new Date('2099-11-12T20:00:00.000Z');

/** The stub catalogue: one dungeon, one 40-man raid. */
const CATALOGUE = {
  'dungeon:36': {
    label: 'The Deadmines',
    kind: 'dungeon' as const,
    size: 5,
    slotConfig: { type: 'mmo' as const, tank: 1, healer: 1, dps: 3, flex: 0 },
  },
  'raid:409': {
    label: 'Molten Core',
    kind: 'raid' as const,
    size: 40,
    slotConfig: { type: 'mmo' as const, tank: 4, healer: 10, dps: 26, flex: 0 },
  },
};
type CatalogueKey = keyof typeof CATALOGUE;
const isKey = (k: string): k is CatalogueKey => k in CATALOGUE;

const stubAdapter: LfgGroupingAdapter = {
  behaviourId: 'rok2372-instance-spec-grouping',
  listGroups: () => Promise.resolve([]),
  describeGroup: (_ctx, key) =>
    Promise.resolve(
      isKey(key)
        ? {
            key,
            label: CATALOGUE[key].label,
            kind: CATALOGUE[key].kind,
            size: CATALOGUE[key].size,
          }
        : null,
    ),
  saveHandDetail: () => Promise.resolve(),
  readMemberDetails: () => Promise.resolve(new Map()),
  buildLockInPatch: (_tx, ctx) => {
    if (!isKey(ctx.groupKey)) return Promise.resolve({ carryover: new Map() });
    const entry = CATALOGUE[ctx.groupKey];
    const id = Number(ctx.groupKey.split(':')[1]);
    return Promise.resolve({
      title: entry.label,
      slotConfig: entry.slotConfig,
      contentInstances: [{ id, name: entry.label }],
      carryover: new Map(),
    });
  },
  buildCarryover: async ({ intentIds }) => {
    const rows = await testApp.db
      .select({ userId: schema.lfgIntents.userId })
      .from(schema.lfgIntents)
      .where(
        inArray(schema.lfgIntents.id, intentIds.length ? intentIds : [-1]),
      );
    return new Map(
      rows.map((r) => [r.userId, { preferredRoles: ['healer' as const] }]),
    );
  },
};

let testApp: TestApp;
let adminToken: string;
let registry: PluginRegistryService;

beforeAll(async () => {
  testApp = await getTestApp();
  registry = testApp.app.get(PluginRegistryService);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

beforeEach(async () => {
  jest
    .spyOn(testApp.app.get(LineupNotificationService), 'notifyEventCreated')
    .mockResolvedValue(undefined);
  await registry.ensureInstalled(OWNER);
  await registry.activate(OWNER);
  registry.registerAdapter(EXTENSION_POINTS.LFG_GROUPING, SLUG, stubAdapter, {
    ownerPluginId: OWNER,
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await registry.activate(OWNER);
  testApp.seed = await truncateAllTables(testApp.db);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

async function post(path: string, token: string, body: object) {
  return testApp.request
    .post(path)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}

/** A poll on a fresh game; with `key`, admin + two members convert into it. */
async function seedPoll(key: CatalogueKey | null) {
  const [a, b] = await createMembers(testApp, 'li-a', 'li-b');
  const game = await createGame(testApp, GAME_NAME, { slug: SLUG });
  if (key) {
    for (const token of [adminToken, a.token, b.token]) {
      const res = await post('/lfg', token, {
        gameId: game.id,
        groupKey: key,
        urgency: 'week',
        handDetail: { roles: ['dps'] },
      });
      expect(res.status).toBe(201);
    }
  }
  const poll = await post('/scheduling-polls', adminToken, { gameId: game.id });
  expect(poll.status).toBe(201);
  const { id: matchId, lineupId } = poll.body as {
    id: number;
    lineupId: number;
  };
  if (key) {
    const conv = await post(
      `/lfg/${game.id}/convert?group=${encodeURIComponent(key)}`,
      adminToken,
      { pollId: matchId },
    );
    expect(conv.status).toBe(201);
  }
  const [slot] = nonEmpty(
    await testApp.db
      .insert(schema.communityLineupScheduleSlots)
      .values({ matchId, proposedTime: SLOT, suggestedBy: 'user' })
      .returning(),
    'slot',
  );
  const voters = [testApp.seed.adminUser.id, a.userId, b.userId];
  for (const userId of voters) {
    await testApp.db
      .insert(schema.communityLineupScheduleVotes)
      .values({ userId, slotId: slot.id, stance: 'yes' });
  }
  return { matchId, lineupId, slotId: slot.id, voters };
}

async function lockInFromSlot(seed: {
  matchId: number;
  lineupId: number;
  slotId: number;
}) {
  const res = await post(
    `/lineups/${seed.lineupId}/schedule/${seed.matchId}/create-event`,
    adminToken,
    { slotId: seed.slotId },
  );
  expect(res.status).toBe(201);
  const eventId = (res.body as { eventId: number }).eventId;
  const [event] = nonEmpty(
    await testApp.db
      .select({
        title: schema.events.title,
        slotConfig: schema.events.slotConfig,
        contentInstances: schema.events.contentInstances,
      })
      .from(schema.events)
      .where(eq(schema.events.id, eventId)),
    'locked-in event',
  );
  const signups = await testApp.db
    .select({
      userId: schema.eventSignups.userId,
      preferredRoles: schema.eventSignups.preferredRoles,
    })
    .from(schema.eventSignups)
    .where(eq(schema.eventSignups.eventId, eventId));
  return { event, signups };
}

describe('expired-path lock-in of an LFG-born poll (ROK-2372)', () => {
  it.each([
    ['dungeon:36', 'The Deadmines', 36],
    ['raid:409', 'Molten Core', 409],
  ] as const)(
    '%s → the event is that instance with its roster and title; voters keep their roles',
    async (key, label, instanceId) => {
      const seed = await seedPoll(key);

      const { event, signups } = await lockInFromSlot(seed);

      expect(event.title).toBe(label);
      expect(event.slotConfig).toEqual(CATALOGUE[key].slotConfig);
      expect(event.contentInstances).toEqual([{ id: instanceId, name: label }]);
      expect(
        Object.fromEntries(signups.map((s) => [s.userId, s.preferredRoles])),
      ).toEqual(Object.fromEntries(seed.voters.map((id) => [id, ['healer']])));
    },
  );

  it('plugin deactivated before lock-in → generic roster, no instance, game-name title', async () => {
    const seed = await seedPoll('dungeon:36');
    await registry.deactivate(OWNER);

    const { event, signups } = await lockInFromSlot(seed);

    expect(event.title).toBe(GAME_NAME);
    expect(event.contentInstances ?? []).toEqual([]);
    expect((event.slotConfig as { type?: string } | null)?.type).toBe(
      'generic',
    );
    expect(signups.every((s) => s.preferredRoles === null)).toBe(true);
  });

  it('a plain poll is unchanged: generic roster, no instance, game-name title', async () => {
    const seed = await seedPoll(null);

    const { event, signups } = await lockInFromSlot(seed);

    expect(event.title).toBe(GAME_NAME);
    expect(event.contentInstances ?? []).toEqual([]);
    expect((event.slotConfig as { type?: string } | null)?.type).toBe(
      'generic',
    );
    expect(signups).toHaveLength(seed.voters.length);
  });
});

/** GET the poll page and return its match detail's `lfgGroup`. */
async function lfgGroupOf(seed: { lineupId: number; matchId: number }) {
  const res = await testApp.request
    .get(`/lineups/${seed.lineupId}/schedule/${seed.matchId}`)
    .set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(200);
  const body = res.body as { match: { lfgGroup?: { key: string } | null } };
  return body.match.lfgGroup ?? null;
}

/**
 * Review m4 (ROK-2372). Each case first proves the poll HAS a group, so the
 * null after the change is the guard under test, not a broken seed.
 */
describe('match detail lfgGroup edge cases (ROK-2372 D7/D8)', () => {
  it('a locked poll gives null: the event is the record now', async () => {
    const seed = await seedPoll('dungeon:36');
    expect((await lfgGroupOf(seed))?.key).toBe('dungeon:36');

    await lockInFromSlot(seed);

    expect(await lfgGroupOf(seed)).toBeNull();
  });

  it('gives null once the owning plugin is deactivated (D3)', async () => {
    const seed = await seedPoll('dungeon:36');
    expect((await lfgGroupOf(seed))?.key).toBe('dungeon:36');

    await registry.deactivate(OWNER);

    expect(await lfgGroupOf(seed)).toBeNull();
  });

  it("ignores converted hands on another game than the poll's (D8)", async () => {
    const seed = await seedPoll('dungeon:36');
    expect((await lfgGroupOf(seed))?.key).toBe('dungeon:36');
    const other = await createGame(testApp, 'Other Game', {
      slug: `${SLUG}-other`,
    });

    await testApp.db
      .update(schema.lfgIntents)
      .set({ gameId: other.id })
      .where(eq(schema.lfgIntents.convertedToPollId, seed.matchId));

    expect(await lfgGroupOf(seed)).toBeNull();
  });
});
