/**
 * ROK-2266 S8 (AC13a/b, AC11 Sync now) — a seeded WoW: Forever hub and its
 * members stay byte-identical (every column, `updated_at` included) across a
 * Classic cron run and a Classic Sync now; the Classic route answers 404 for
 * a Forever hub id without any Blizzard call. Both Blizzard clients are
 * stubbed (no network: AC16). Fleet-only.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../../common/testing/test-app';
import { loginAsAdmin } from '../../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../../common/testing/narrow';
import * as schema from '../../../../drizzle/schema';
import { SettingsService } from '../../../../settings/settings.service';
import { PluginRegistryService } from '../../../plugin-host/plugin-registry.service';
import { BlizzardService } from '../../blizzard.service';
import { BlizzardClassicGuildClient } from './classic-guild.client';
import type {
  ClassicFetchOutcome,
  ClassicGuildRoster,
} from './classic-guild.fetch';
import { ClassicRosterSyncJob } from './classic-roster-sync.job';
import { CLASSIC_SYNC_NOT_CLASSIC_MESSAGE } from './classic-roster-sync.outcome';
import {
  CLASSIC_ROSTER_SYNC_OFF_MESSAGE,
  WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY,
} from './classic-roster.switch';

let testApp: TestApp;
let adminToken: string;
let client: BlizzardClassicGuildClient;
let spies: jest.SpyInstance[] = [];
let rosterSpy: jest.SpiedFunction<BlizzardClassicGuildClient['fetchRoster']>;
let foreverFetchSpy: jest.SpyInstance;

const tag = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const classicUrl = (id: number) =>
  `/plugins/wow/guilds/${id}/classic-roster/sync`;
const post = (id: number) =>
  testApp.request
    .post(classicUrl(id))
    .set('Authorization', `Bearer ${adminToken}`);

const ROSTER: ClassicFetchOutcome<ClassicGuildRoster> = {
  kind: 'found',
  value: {
    blizzardGuildId: null,
    members: [
      {
        name: 'Char01',
        level: 60,
        classId: 8,
        rank: 0,
        blizzardId: 701,
        realmSlug: 'whitemane',
      },
    ],
  },
};

async function ensureGame(slug: string, prefix: string | null) {
  const g = schema.games;
  const [found] = await testApp.db.select().from(g).where(eq(g.slug, slug));
  if (found) {
    if (prefix !== null) {
      await testApp.db
        .update(g)
        .set({ apiNamespacePrefix: prefix })
        .where(eq(g.id, found.id));
    }
    return found.id;
  }
  const rows = await testApp.db
    .insert(g)
    .values({ name: slug, slug, apiNamespacePrefix: prefix })
    .returning();
  return nonEmpty(rows, `game ${slug}`)[0].id;
}

/** A Forever hub (realmless, slugged) with two Blizzard-sourced members. */
async function seedForeverHub(): Promise<number> {
  const name = `Forever ${tag()}`;
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: await ensureGame('world-of-warcraft-forever', null),
        region: 'us',
        name,
        nameKey: name.toLowerCase(),
        source: 'addon_import',
        guildSlug: `forever-${tag()}`,
      })
      .returning({ id: schema.guilds.id }),
    'forever hub',
  );
  const seen = new Date('2026-11-10T00:00:00Z');
  await testApp.db.insert(schema.guildMembers).values(
    ['Ana', 'Bo'].map((characterName, i) => ({
      guildId: g.id,
      guid: null,
      blizzardCharacterId: 900 + i,
      characterName,
      level: 60,
      source: 'blizzard',
      lastSeenAt: seen,
      blizzardSeenAt: seen,
    })),
  );
  return g.id;
}

async function seedClassicHub(): Promise<number> {
  const name = `Guild${tag()}`;
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: await ensureGame('world-of-warcraft-classic', 'classic1x'),
        kind: 'wow_guild',
        region: 'us',
        name,
        nameKey: name.toLowerCase(),
        source: 'blizzard',
        realmSlug: 'whitemane',
        guildSlug: name.toLowerCase(),
      })
      .returning({ id: schema.guilds.id }),
    'classic hub',
  );
  return g.id;
}

/** Every column of the hub row and its member rows. */
async function snapshot(guildId: number) {
  const guild = await testApp.db
    .select()
    .from(schema.guilds)
    .where(eq(schema.guilds.id, guildId));
  const members = await testApp.db
    .select()
    .from(schema.guildMembers)
    .where(eq(schema.guildMembers.guildId, guildId))
    .orderBy(schema.guildMembers.id);
  return { guild, members };
}

async function setClassicSwitch(value: 'true' | 'false') {
  const settings = testApp.app.get(SettingsService);
  await settings.set(WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY, value);
  settings.invalidateCache(true);
}

beforeAll(async () => {
  testApp = await getTestApp();
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('blizzard');
  await registry.activate('blizzard');
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  client = testApp.app.get(BlizzardClassicGuildClient);
});

beforeEach(() => {
  rosterSpy = jest.spyOn(client, 'fetchRoster').mockResolvedValue(ROSTER);
  foreverFetchSpy = jest
    .spyOn(testApp.app.get(BlizzardService), 'fetchForeverGuildRoster')
    .mockResolvedValue(null);
  spies = [
    rosterSpy,
    foreverFetchSpy,
    jest.spyOn(client, 'isConfigured').mockResolvedValue(true),
    jest.spyOn(client, 'fetchSummary').mockResolvedValue({ kind: 'not_found' }),
    // No real D6 wall-clock gap between guilds (review MINOR-6).
    jest
      .spyOn(testApp.app.get(ClassicRosterSyncJob), 'pause')
      .mockResolvedValue(undefined),
  ];
});

afterEach(async () => {
  spies.forEach((s) => s.mockRestore());
  await setClassicSwitch('true');
});

// No afterAll truncate: the shared integration setup closes the pool.

describe('ROK-2266 S8 — Forever hubs are untouched by the Classic sync (AC13)', () => {
  it('a Classic cron run + Classic Sync now leave the Forever rows byte-identical', async () => {
    const foreverId = await seedForeverHub();
    const classicId = await seedClassicHub();
    const before = await snapshot(foreverId);
    expect(before.members).toHaveLength(2);

    const tally = await testApp.app.get(ClassicRosterSyncJob).run();
    expect(tally?.ok).toBeGreaterThanOrEqual(1);
    const res = await post(classicId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      syncedAt: expect.any(String),
      members: 1,
    });

    expect(await snapshot(foreverId)).toEqual(before);
    expect(foreverFetchSpy).not.toHaveBeenCalled();
    const fetchedSlugs = rosterSpy.mock.calls.map(([t]) => t.guildSlug);
    expect(fetchedSlugs).not.toContain(before.guild[0]?.guildSlug);
  });

  it('POST classic-roster/sync on a Forever hub id → 404, no Blizzard call', async () => {
    const foreverId = await seedForeverHub();
    const before = await snapshot(foreverId);
    const res = await post(foreverId);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(CLASSIC_SYNC_NOT_CLASSIC_MESSAGE);
    expect(rosterSpy).not.toHaveBeenCalled();
    expect(foreverFetchSpy).not.toHaveBeenCalled();
    expect(await snapshot(foreverId)).toEqual(before);
  });
});

describe('ROK-2266 — Classic Sync now switch (AC11)', () => {
  it('switch off → 403 with the off message, no fetch, status untouched', async () => {
    const classicId = await seedClassicHub();
    await setClassicSwitch('false');
    const res = await post(classicId);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(CLASSIC_ROSTER_SYNC_OFF_MESSAGE);
    expect(rosterSpy).not.toHaveBeenCalled();
    const [row] = await testApp.db
      .select({ s: schema.guilds.blizzardRosterStatus })
      .from(schema.guilds)
      .where(eq(schema.guilds.id, classicId));
    expect(row?.s).toBeNull();
  });
});
