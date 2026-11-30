/**
 * ROK-2266 S7 (AC10–AC12) — the Classic roster cron against the real DB,
 * resolved from the app's own wiring: which hubs are due, and how the Classic
 * and Forever kill switches stay independent. The Classic client's fetches
 * and `isConfigured` are stubbed (no network: AC16). Fleet-only.
 */
import type * as SentryModule from '@sentry/nestjs';
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../../common/testing/test-app';
import { truncateAllTables } from '../../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../../common/testing/narrow';
import * as schema from '../../../../drizzle/schema';
import type { SettingKey } from '../../../../drizzle/schema/app-settings';
import { SettingsService } from '../../../../settings/settings.service';
import { WOW_FOREVER_ARMORY_IMPORT_KEY } from '../../forever.settings';
import { BlizzardRosterSyncJob } from '../blizzard-roster-sync.job';
import { BlizzardClassicGuildClient } from './classic-guild.client';
import type {
  ClassicFetchOutcome,
  ClassicGuildRoster,
  ClassicGuildSummary,
} from './classic-guild.fetch';
import {
  CLASSIC_UNAVAILABLE_BACKOFF_MS,
  ClassicRosterSyncJob,
} from './classic-roster-sync.job';
import { WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY } from './classic-roster.switch';

const sentry = jest.requireActual<typeof SentryModule>('@sentry/nestjs');
const captureException = jest.spyOn(sentry, 'captureException');

let testApp: TestApp;
let job: ClassicRosterSyncJob;
let client: BlizzardClassicGuildClient;
let configuredSpy: jest.SpyInstance;
let rosterSpy: jest.SpyInstance;
let summarySpy: jest.SpyInstance;
let pauseSpy: jest.SpyInstance;
let seq = 0;

const ROSTER: ClassicFetchOutcome<ClassicGuildRoster> = {
  kind: 'found',
  value: {
    blizzardGuildId: null,
    members: [
      {
        name: 'Char01',
        level: 60,
        classId: 8,
        rank: 1,
        blizzardId: 501,
        realmSlug: 'whitemane',
      },
    ],
  },
};
const NO_SUMMARY: ClassicFetchOutcome<ClassicGuildSummary> = {
  kind: 'not_found',
};

async function ensureGame(slug: string, prefix: string | null) {
  const g = schema.games;
  const [found] = await testApp.db.select().from(g).where(eq(g.slug, slug));
  if (found) {
    await testApp.db
      .update(g)
      .set({ apiNamespacePrefix: prefix })
      .where(eq(g.id, found.id));
    return found.id;
  }
  const rows = await testApp.db
    .insert(g)
    .values({ name: slug, slug, apiNamespacePrefix: prefix })
    .returning();
  return nonEmpty(rows, `game ${slug}`)[0].id;
}

/** One hub; unique name + guild slug per call. */
async function hub(
  game: [string, string | null],
  over: Partial<schema.GuildInsert> = {},
): Promise<number> {
  seq += 1;
  const name = `Guild${String(seq).padStart(2, '0')}`;
  const rows = await testApp.db
    .insert(schema.guilds)
    .values({
      gameId: await ensureGame(game[0], game[1]),
      kind: 'wow_guild',
      region: 'us',
      name,
      nameKey: name.toLowerCase(),
      source: 'blizzard',
      realmSlug: 'whitemane',
      guildSlug: name.toLowerCase(),
      ...over,
    })
    .returning({ id: schema.guilds.id });
  return nonEmpty(rows, name)[0].id;
}

const ERA: [string, string] = ['world-of-warcraft-classic', 'classic1x'];
const ANNIV: [string, string] = [
  'world-of-warcraft-burning-crusade-classic-anniversary-edition',
  'classicann',
];
const MOP: [string, string] = ['rok2266-mop-classic', 'classic'];
const RETAIL: [string, null] = ['world-of-warcraft', null];
const FOREVER: [string, null] = ['world-of-warcraft-forever', null];

async function setSwitch(key: SettingKey, value: 'true' | 'false') {
  const settings = testApp.app.get(SettingsService);
  await settings.set(key, value);
  settings.invalidateCache(true);
}

const statusOf = async (id: number) =>
  nonEmpty(
    await testApp.db
      .select({ s: schema.guilds.blizzardRosterStatus })
      .from(schema.guilds)
      .where(eq(schema.guilds.id, id)),
    `guild ${id}`,
  )[0].s;

beforeAll(async () => {
  testApp = await getTestApp();
  job = testApp.app.get(ClassicRosterSyncJob);
  client = testApp.app.get(BlizzardClassicGuildClient);
});

beforeEach(() => {
  configuredSpy = jest.spyOn(client, 'isConfigured').mockResolvedValue(true);
  rosterSpy = jest.spyOn(client, 'fetchRoster').mockResolvedValue(ROSTER);
  summarySpy = jest.spyOn(client, 'fetchSummary').mockResolvedValue(NO_SUMMARY);
  // No real D6 wall-clock gap between guilds (review MINOR-6).
  pauseSpy = jest.spyOn(job, 'pause').mockResolvedValue(undefined);
  captureException.mockClear();
});

afterEach(async () => {
  configuredSpy.mockRestore();
  rosterSpy.mockRestore();
  summarySpy.mockRestore();
  pauseSpy.mockRestore();
  testApp.seed = await truncateAllTables(testApp.db);
  testApp.app.get(SettingsService).invalidateCache(true);
});

afterAll(() => captureException.mockRestore());

describe('ROK-2266 S7 — listDueClassicGuildIds (AC10)', () => {
  it('lists only syncable Classic hubs, least-recently synced first', async () => {
    const eraOld = await hub(ERA, {
      blizzardRosterSyncedAt: new Date('2026-11-01T00:00:00Z'),
    });
    const eraNew = await hub(ERA, {
      blizzardRosterSyncedAt: new Date('2026-11-20T00:00:00Z'),
    });
    const anniv = await hub(ANNIV);
    const excluded = [
      await hub(MOP),
      await hub(RETAIL),
      await hub(FOREVER, { realmSlug: null, source: 'addon_import' }),
      await hub(ERA, { hiddenAt: new Date() }),
      await hub(ERA, { blizzardSummaryStatus: 'disbanded' }),
      await hub(ERA, { realmSlug: '' }),
      await hub(ERA, { guildSlug: null }),
      await hub(ERA, { kind: 'game_community' }),
    ];
    const due = await job.listDueClassicGuildIds();
    expect(due).toEqual([anniv, eraOld, eraNew]);
    expect(due.filter((id) => excluded.includes(id))).toEqual([]);
  });
});

describe('ROK-2266 S7 — a 403 guild is backed off (Linear, review MINOR-2)', () => {
  const NOW = new Date('2026-11-28T12:00:00Z');
  const ago = (ms: number) => new Date(NOW.getTime() - ms);

  it('the cron skips an unavailable hub inside the back-off window, lists it after', async () => {
    const recent = await hub(ERA, {
      blizzardRosterStatus: 'unavailable',
      updatedAt: ago(CLASSIC_UNAVAILABLE_BACKOFF_MS - 60_000),
    });
    const expired = await hub(ERA, {
      blizzardRosterStatus: 'unavailable',
      updatedAt: ago(CLASSIC_UNAVAILABLE_BACKOFF_MS + 60_000),
    });
    const okRecent = await hub(ERA, {
      blizzardRosterStatus: 'ok',
      updatedAt: ago(60_000),
    });
    const due = await job.listDueClassicGuildIds(NOW);
    expect(due).not.toContain(recent);
    expect([...due].sort()).toEqual([expired, okRecent].sort());
  });

  it('Sync now still tries a backed-off unavailable hub', async () => {
    const id = await hub(ERA, {
      blizzardRosterStatus: 'unavailable',
      updatedAt: new Date(),
    });
    const res = await job.syncNow(id);
    expect(rosterSpy).toHaveBeenCalledTimes(1);
    expect(res.status).toBe('ok');
    expect(await statusOf(id)).toBe('ok');
  });
});

describe('ROK-2266 S7 — kill switches and keys (AC11, AC12)', () => {
  it('Classic switch off: the run returns null, fetches nothing, writes nothing', async () => {
    const id = await hub(ERA);
    await setSwitch(WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY, 'false');
    await expect(job.run()).resolves.toBeNull();
    expect(rosterSpy).not.toHaveBeenCalled();
    expect(await statusOf(id)).toBeNull();
    // The Forever job is not gated by the Classic switch.
    const forever = await testApp.app.get(BlizzardRosterSyncJob).run();
    expect(forever).not.toBeNull();
  });

  it('Forever switch off: the Classic run still syncs; the Forever run is skipped', async () => {
    const id = await hub(ERA);
    await setSwitch(WOW_FOREVER_ARMORY_IMPORT_KEY, 'false');
    const tally = await job.run();
    expect(tally).toEqual({
      ok: 1,
      notFound: 0,
      unavailable: 0,
      rateLimited: 0,
      error: 0,
      skipped: 0,
    });
    expect(rosterSpy).toHaveBeenCalledTimes(1);
    expect(await statusOf(id)).toBe('ok');
    await expect(
      testApp.app.get(BlizzardRosterSyncJob).run(),
    ).resolves.toBeNull();
  });

  it('no Blizzard keys: the run returns null, no fetch, no write, no Sentry', async () => {
    const id = await hub(ERA);
    configuredSpy.mockResolvedValue(false);
    await expect(job.run()).resolves.toBeNull();
    expect(rosterSpy).not.toHaveBeenCalled();
    expect(summarySpy).not.toHaveBeenCalled();
    expect(await statusOf(id)).toBeNull();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('a 403 and a 404 are tallied and stored without stopping the loop', async () => {
    const a = await hub(ERA);
    const b = await hub(ANNIV);
    rosterSpy
      .mockResolvedValueOnce({ kind: 'unavailable' })
      .mockResolvedValueOnce({ kind: 'not_found' });
    const tally = await job.run();
    expect(tally).toMatchObject({ unavailable: 1, notFound: 1, error: 0 });
    expect([await statusOf(a), await statusOf(b)].sort()).toEqual([
      'not_found',
      'unavailable',
    ]);
  });
});
