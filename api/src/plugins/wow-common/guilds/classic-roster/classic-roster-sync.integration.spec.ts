/**
 * ROK-2266 S6 (AC6–AC9) — the Classic guild roster sync against the real DB.
 * The Blizzard client is a real `BlizzardClassicGuildClient` whose two fetch
 * methods are stubbed (no network: AC16); the service is built by hand so the
 * spec does not depend on module wiring. Fleet-only.
 */
import { BadRequestException } from '@nestjs/common';
import type * as SentryModule from '@sentry/nestjs';
import { and, eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../../common/testing/test-app';
import { truncateAllTables } from '../../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../../common/testing/narrow';
import * as schema from '../../../../drizzle/schema';
import { SettingsService } from '../../../../settings/settings.service';
import { ROSTER_FLAG_TITLE } from '../../addon-import/addon-import-guild.flag';
import { BlizzardAuthService } from '../../blizzard-auth.service';
import { BlizzardNotConfiguredError } from '../../blizzard-not-configured.error';
import { inLatestSnapshot } from '../guild-membership.helpers';
import { RosterInsightsCache } from '../roster-insights/roster-insights.cache';
import { BlizzardClassicGuildClient } from './classic-guild.client';
import type {
  ClassicFetchOutcome,
  ClassicGuildMember,
  ClassicGuildRoster,
  ClassicGuildSummary,
} from './classic-guild.fetch';
import { ClassicRosterSyncService } from './classic-roster-sync.service';
import {
  WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY,
  isClassicRosterSyncEnabled,
} from './classic-roster.switch';

/** Spy on the live CJS module (see blizzard-roster-sync.integration.spec). */
const sentry = jest.requireActual<typeof SentryModule>('@sentry/nestjs');
const captureException = jest.spyOn(sentry, 'captureException');
const captureMessage = jest.spyOn(sentry, 'captureMessage');

const CLASSIC_SLUG = 'world-of-warcraft-classic';
const GUILD_ID = 4242;
const DAY_MS = 86_400_000;

let testApp: TestApp;
let client: BlizzardClassicGuildClient;
let service: ClassicRosterSyncService;
let rosterSpy: jest.SpyInstance;
let summarySpy: jest.SpyInstance;

const member = (
  name: string,
  realmSlug: string,
  blizzardId: number | null,
  level = 60,
): ClassicGuildMember => ({
  name,
  level,
  classId: 8,
  rank: 3,
  blizzardId,
  realmSlug,
});
const roster = (
  members: ClassicGuildMember[],
  blizzardGuildId: number | null = GUILD_ID,
): ClassicFetchOutcome<ClassicGuildRoster> => ({
  kind: 'found',
  value: { blizzardGuildId, members },
});
const summary = (
  blizzardGuildId = GUILD_ID,
): ClassicFetchOutcome<ClassicGuildSummary> => ({
  kind: 'found',
  value: {
    blizzardGuildId,
    foundedAt: new Date('2019-08-27T00:00:00Z'),
    faction: 'Horde',
  },
});

async function ensureGame(slug: string, prefix: string): Promise<number> {
  const g = schema.games;
  const [found] = await testApp.db.select().from(g).where(eq(g.slug, slug));
  if (found) {
    await testApp.db
      .update(g)
      .set({ apiNamespacePrefix: prefix })
      .where(eq(g.id, found.id));
    return found.id;
  }
  const values = { name: slug, slug, apiNamespacePrefix: prefix };
  const rows = await testApp.db.insert(g).values(values).returning();
  return nonEmpty(rows, `game ${slug}`)[0].id;
}

/** A realmed Classic Era hub (`classic1x`), as ROK-2267 will create it. */
async function seedHub(over: Partial<schema.GuildInsert> = {}) {
  const gameId = await ensureGame(CLASSIC_SLUG, 'classic1x');
  const rows = await testApp.db
    .insert(schema.guilds)
    .values({
      gameId,
      kind: 'wow_guild',
      region: 'us',
      name: 'Guild01',
      nameKey: 'guild01',
      source: 'blizzard',
      realmSlug: 'whitemane',
      guildSlug: 'guild01',
      ...over,
    })
    .returning();
  return nonEmpty(rows, 'classic hub')[0];
}

const memberRows = (guildId: number) =>
  testApp.db
    .select()
    .from(schema.guildMembers)
    .where(eq(schema.guildMembers.guildId, guildId))
    .orderBy(schema.guildMembers.id);
const rowView = (r: schema.GuildMemberSelect) => ({
  name: r.characterName,
  realm: r.realmSlug,
  id: r.blizzardCharacterId,
  source: r.source,
  guid: r.guid,
  rankName: r.rankName,
  rankIndex: r.rankIndex,
  cls: r.class,
});
const guildRow = async (id: number) =>
  nonEmpty(
    await testApp.db
      .select()
      .from(schema.guilds)
      .where(eq(schema.guilds.id, id)),
    'guild row',
  )[0];
async function liveNames(guildId: number): Promise<string[]> {
  const rows = await testApp.db
    .select({ name: schema.guildMembers.characterName })
    .from(schema.guildMembers)
    .innerJoin(schema.guilds, eq(schema.guilds.id, schema.guildMembers.guildId))
    .where(and(eq(schema.guildMembers.guildId, guildId), inLatestSnapshot()));
  return rows.map((r) => r.name).sort();
}

const sync = (guildId: number) => service.syncClassicGuildRoster(guildId);

beforeAll(async () => {
  testApp = await getTestApp();
  const settings = testApp.app.get(SettingsService);
  client = new BlizzardClassicGuildClient(
    testApp.app.get(BlizzardAuthService),
    settings,
  );
  service = new ClassicRosterSyncService(
    testApp.db,
    client,
    settings,
    testApp.app.get(RosterInsightsCache),
  );
});

beforeEach(() => {
  rosterSpy = jest.spyOn(client, 'fetchRoster');
  summarySpy = jest.spyOn(client, 'fetchSummary');
  summarySpy.mockResolvedValue(summary());
  captureException.mockClear();
  captureMessage.mockClear();
  captureException.mockReturnValue('event-id');
  captureMessage.mockReturnValue('event-id');
});

afterEach(async () => {
  rosterSpy.mockRestore();
  summarySpy.mockRestore();
  testApp.seed = await truncateAllTables(testApp.db);
});

afterAll(() => {
  captureException.mockRestore();
  captureMessage.mockRestore();
});

describe('ROK-2266 S6 — Classic roster sync applies a fetched roster', () => {
  it('AC6: first sync inserts realmed Blizzard rows, stamps ok + summary facts', async () => {
    const hub = await seedHub();
    rosterSpy.mockResolvedValue(
      roster([
        member('Char01', 'whitemane', 101),
        member('Char02', 'bigglesworth', 102),
        // Same name on a sibling realm of the connected group = its own row.
        member('Char01', 'bigglesworth', 103),
      ]),
    );
    const res = await sync(hub.id);
    expect(res).toEqual({ status: 'ok', updated: 0, inserted: 3, departed: 0 });
    const rows = await memberRows(hub.id);
    // D14: no GUID, no rank name, `blizzard` source, vanilla class id 8.
    const fixed = {
      source: 'blizzard',
      guid: null,
      rankName: null,
      rankIndex: 3,
      cls: 'Mage',
    };
    expect(rows.map(rowView)).toEqual([
      { name: 'Char01', realm: 'whitemane', id: 101, ...fixed },
      { name: 'Char02', realm: 'bigglesworth', id: 102, ...fixed },
      { name: 'Char01', realm: 'bigglesworth', id: 103, ...fixed },
    ]);
    const g = await guildRow(hub.id);
    expect(g.blizzardRosterStatus).toBe('ok');
    expect(g.blizzardRosterSyncedAt).not.toBeNull();
    expect(g.memberCount).toBe(3);
    // D9: a hub with no stored id adopts the body's; ruling 5 summary facts.
    expect(g.blizzardGuildId).toBe(GUILD_ID);
    expect(g.blizzardSummaryStatus).toBe('ok');
    expect(g.faction).toBe('Horde');
    expect(g.foundedAt?.toISOString()).toBe('2019-08-27T00:00:00.000Z');
    expect(rosterSpy).toHaveBeenCalledWith({
      region: 'us',
      realmSlug: 'whitemane',
      guildSlug: 'guild01',
      prefix: 'classic1x',
    });
    expect(captureException).not.toHaveBeenCalled();
  });

  it('AC7: second sync soft-removes the departed, inserts the newcomer, logs a ding', async () => {
    const hub = await seedHub();
    rosterSpy.mockResolvedValue(
      roster([
        member('Char01', 'whitemane', 101, 58),
        member('Char02', 'bigglesworth', 102),
      ]),
    );
    await sync(hub.id);
    rosterSpy.mockResolvedValue(
      roster([
        member('Char01', 'whitemane', 101, 60),
        member('Char03', 'whitemane', 104),
      ]),
    );
    const res = await sync(hub.id);
    expect(res).toEqual({ status: 'ok', updated: 1, inserted: 1, departed: 1 });
    expect(await liveNames(hub.id)).toEqual(['Char01', 'Char03']);
    // Soft removal: the departed row still exists, nothing deleted.
    expect((await memberRows(hub.id)).map((r) => r.characterName)).toEqual([
      'Char01',
      'Char02',
      'Char03',
    ]);
    const dings = await testApp.db.select().from(schema.guildMemberLevelEvents);
    expect(dings.map((d) => [d.fromLevel, d.toLevel])).toEqual([[58, 60]]);
  });

  it('a departed member who re-joins is matched to their old row, not inserted (ROK-2422)', async () => {
    const hub = await seedHub();
    rosterSpy.mockResolvedValue(
      roster([
        member('Char01', 'whitemane', 101),
        member('Char02', 'whitemane', 102),
      ]),
    );
    await sync(hub.id);
    const [, departedRow] = await memberRows(hub.id);
    const departedId = departedRow?.id;
    expect(departedId).toEqual(expect.any(Number));
    rosterSpy.mockResolvedValue(roster([member('Char01', 'whitemane', 101)]));
    expect(await sync(hub.id)).toMatchObject({ departed: 1 });
    expect(await liveNames(hub.id)).toEqual(['Char01']);

    // Char02 is back: `loadExisting` must still see the departed row.
    rosterSpy.mockResolvedValue(
      roster([
        member('Char01', 'whitemane', 101),
        member('Char02', 'whitemane', 102),
      ]),
    );
    const res = await sync(hub.id);
    expect(res).toEqual({ status: 'ok', updated: 2, inserted: 0, departed: 0 });
    const rows = await memberRows(hub.id);
    expect(rows.map((r) => [r.id, r.characterName])).toEqual([
      [expect.any(Number), 'Char01'],
      [departedId, 'Char02'],
    ]);
    expect(await liveNames(hub.id)).toEqual(['Char01', 'Char02']);
  });

  it('AC7: a mass drop (≥5 and >25%) raises the shared staff flag', async () => {
    const hub = await seedHub();
    const all = Array.from({ length: 8 }, (_, i) =>
      member(`Char0${i + 1}`, 'whitemane', 200 + i),
    );
    const rosterFlags = () =>
      testApp.db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.title, ROSTER_FLAG_TITLE));
    rosterSpy.mockResolvedValue(roster(all));
    await sync(hub.id);
    // The hub's first roster is the window's baseline: never flagged.
    expect(await rosterFlags()).toEqual([]);
    rosterSpy.mockResolvedValue(roster(all.slice(0, 2)));
    expect((await sync(hub.id)).status).toBe('ok');
    const flags = await rosterFlags();
    expect(flags.length).toBeGreaterThan(0);
    for (const f of flags) {
      expect(f.payload).toMatchObject({ guildId: hub.id, removed: 6, live: 8 });
    }
  });

  it('AC8 (D9): a different Blizzard guild id writes nothing, status error, one Sentry warning', async () => {
    const hub = await seedHub({ blizzardGuildId: 1111 });
    rosterSpy.mockResolvedValue(
      roster([member('Char01', 'whitemane', 101)], 2222),
    );
    const res = await sync(hub.id);
    expect(res.status).toBe('mismatch');
    expect(await memberRows(hub.id)).toEqual([]);
    const g = await guildRow(hub.id);
    expect(g.blizzardRosterStatus).toBe('error');
    expect(g.blizzardGuildId).toBe(1111);
    expect(g.lastSnapshotAt).toBeNull();
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage).toHaveBeenCalledWith(
      'Classic roster guild id mismatch',
      expect.objectContaining({
        level: 'warning',
        fingerprint: ['classic-roster-guild-id-mismatch', String(hub.id)],
      }),
    );
    // The summary of the wrong guild is never fetched or stored.
    expect(summarySpy).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('AC9: 403 → unavailable, members untouched, never disbanded, switch untouched, no Sentry', async () => {
    const hub = await seedHub();
    rosterSpy.mockResolvedValue(roster([member('Char01', 'whitemane', 101)]));
    await sync(hub.id);
    const before = await memberRows(hub.id);
    // A 404 run older than DISBANDED_AFTER_MS: one more 404 WOULD disband it.
    const since = new Date(Date.now() - 8 * DAY_MS);
    await testApp.db
      .update(schema.guilds)
      .set({ blizzardSummaryStatus: 'not_found', blizzardNotFoundSince: since })
      .where(eq(schema.guilds.id, hub.id));
    rosterSpy.mockResolvedValue({ kind: 'unavailable' });
    summarySpy.mockResolvedValue({ kind: 'unavailable' });
    expect(await sync(hub.id)).toEqual({ status: 'unavailable' });
    expect(await memberRows(hub.id)).toEqual(before);
    const g = await guildRow(hub.id);
    expect(g.blizzardRosterStatus).toBe('unavailable');
    expect(g.blizzardSummaryStatus).toBe('not_found');
    expect(g.blizzardNotFoundSince?.getTime()).toBe(since.getTime());
    const settings = testApp.app.get(SettingsService);
    expect(await settings.get(WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY)).toBeNull();
    expect(await isClassicRosterSyncEnabled(settings)).toBe(true);
    expect(captureException).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('404 → status not_found and the existing 404 run disbands the guild', async () => {
    const hub = await seedHub({
      blizzardGuildId: GUILD_ID,
      blizzardSummaryStatus: 'not_found',
      blizzardNotFoundSince: new Date(Date.now() - 8 * DAY_MS),
    });
    rosterSpy.mockResolvedValue({ kind: 'not_found' });
    summarySpy.mockResolvedValue({ kind: 'not_found' });
    expect(await sync(hub.id)).toEqual({ status: 'not_found' });
    const g = await guildRow(hub.id);
    expect(g.blizzardRosterStatus).toBe('not_found');
    expect(g.blizzardSummaryStatus).toBe('disbanded');
    expect(captureException).not.toHaveBeenCalled();
  });

  it('429 exhausted → rate_limited, status and members untouched, no summary call', async () => {
    const hub = await seedHub({ blizzardRosterStatus: 'ok' });
    rosterSpy.mockResolvedValue({ kind: 'rate_limited' });
    expect(await sync(hub.id)).toEqual({ status: 'rate_limited' });
    expect((await guildRow(hub.id)).blizzardRosterStatus).toBe('ok');
    expect(summarySpy).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('empty 200 → skipped_empty, nothing stamped', async () => {
    const hub = await seedHub();
    rosterSpy.mockResolvedValue(roster([]));
    expect(await sync(hub.id)).toEqual({ status: 'skipped_empty' });
    const g = await guildRow(hub.id);
    expect(g.blizzardRosterStatus).toBe('skipped_empty');
    expect(g.lastSnapshotAt).toBeNull();
  });

  it('missing keys → BlizzardNotConfiguredError rethrown, status untouched, no Sentry', async () => {
    const hub = await seedHub();
    rosterSpy.mockRejectedValue(new BlizzardNotConfiguredError());
    await expect(sync(hub.id)).rejects.toBeInstanceOf(
      BlizzardNotConfiguredError,
    );
    expect((await guildRow(hub.id)).blizzardRosterStatus).toBeNull();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('other upstream failure → status error, Sentry tagged, rethrown', async () => {
    const hub = await seedHub();
    rosterSpy.mockRejectedValue(new Error('upstream 500'));
    await expect(sync(hub.id)).rejects.toThrow('upstream 500');
    expect((await guildRow(hub.id)).blizzardRosterStatus).toBe('error');
    expect(captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({ guildId: String(hub.id) }),
      }),
    );
  });

  it('a realmless (Forever-shaped) hub or a MoP-prefix hub is skipped with no Blizzard call', async () => {
    const realmless = await seedHub({
      realmSlug: null,
      name: 'G2',
      nameKey: 'g2',
    });
    const mopGame = await ensureGame(
      'world-of-warcraft-mop-classic',
      'classic',
    );
    const mop = await seedHub({ gameId: mopGame, name: 'G3', nameKey: 'g3' });
    expect(await sync(realmless.id)).toEqual({ status: 'skipped' });
    expect(await sync(mop.id)).toEqual({ status: 'skipped' });
    expect(rosterSpy).not.toHaveBeenCalled();
  });

  it('kill switch off → disabled, nothing fetched or written', async () => {
    const hub = await seedHub();
    const settings = testApp.app.get(SettingsService);
    await settings.set(WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY, 'false');
    try {
      expect(await sync(hub.id)).toEqual({ status: 'disabled' });
      expect(rosterSpy).not.toHaveBeenCalled();
      expect((await guildRow(hub.id)).blizzardRosterStatus).toBeNull();
    } finally {
      await settings.delete(WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY);
    }
  });
});

describe('ROK-2266 — Classic sync status writes (review MINOR-2/3/4)', () => {
  /** Move the hub to another guild slug while the roster fetch is in flight. */
  const renameDuringFetch =
    (hubId: number, out: ClassicFetchOutcome<ClassicGuildRoster>) =>
    async () => {
      await testApp.db
        .update(schema.guilds)
        .set({ guildSlug: 'guild02' })
        .where(eq(schema.guilds.id, hubId));
      return out;
    };

  it.each(['not_found', 'unavailable'] as const)(
    'a %s for the old slug is not written onto a hub renamed mid-fetch',
    async (kind) => {
      const hub = await seedHub();
      rosterSpy.mockImplementation(renameDuringFetch(hub.id, { kind }));
      expect(await sync(hub.id)).toEqual({ status: kind });
      const g = await guildRow(hub.id);
      expect(g.guildSlug).toBe('guild02');
      expect(g.blizzardRosterStatus).toBeNull();
    },
  );

  it('an empty 200 for the old slug is not written onto a hub renamed mid-fetch', async () => {
    const hub = await seedHub();
    rosterSpy.mockImplementation(renameDuringFetch(hub.id, roster([])));
    expect(await sync(hub.id)).toEqual({ status: 'skipped_empty' });
    expect((await guildRow(hub.id)).blizzardRosterStatus).toBeNull();
  });

  it('403 → the summary is not fetched (a refused guild is not re-asked)', async () => {
    const hub = await seedHub();
    rosterSpy.mockResolvedValue({ kind: 'unavailable' });
    expect(await sync(hub.id)).toEqual({ status: 'unavailable' });
    expect(summarySpy).not.toHaveBeenCalled();
  });

  it('a slug the URL builder rejects (400) → status error, rethrown, no Sentry', async () => {
    const hub = await seedHub();
    rosterSpy.mockRejectedValue(new BadRequestException('Invalid realm slug'));
    await expect(sync(hub.id)).rejects.toBeInstanceOf(BadRequestException);
    expect((await guildRow(hub.id)).blizzardRosterStatus).toBe('error');
    expect(captureException).not.toHaveBeenCalled();
  });
});
