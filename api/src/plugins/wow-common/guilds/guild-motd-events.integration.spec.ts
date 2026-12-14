/**
 * ROK-2458 — the MOTD follows this week's events, against a real database.
 * L2: `GuildMotdEventsService.recompose` (switch on composes; only events
 * tagged to THIS guild are listed — never another guild's nor an untagged
 * one; a full event is absent; an unchanged result writes nothing; switch off
 * writes nothing). L3 adds the PUT `motdEvents` block / DTO cases below.
 */
import { eq, inArray } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { GuildMotdEventsService } from './guild-motd-events.service';

const SNAP = new Date('2026-11-08T20:00:00.000Z');
const HOUR = 3_600_000;

let testApp: TestApp;
let service: GuildMotdEventsService;
let guildId: number;
let otherGuildId: number;

async function insertGuild(name: string): Promise<number> {
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: testApp.seed.game.id,
        kind: 'wow_guild',
        region: 'us',
        name,
        nameKey: name.toLowerCase(),
        source: 'addon_import',
        lastSnapshotAt: SNAP,
      })
      .returning(),
    'guild',
  );
  return g.id;
}

interface EvSpec {
  title: string;
  startInH: number;
  guild: number | null;
  maxAttendees?: number;
}

async function insertEvent(e: EvSpec): Promise<number> {
  const start = new Date(Date.now() + e.startInH * HOUR);
  const [row] = nonEmpty(
    await testApp.db
      .insert(schema.events)
      .values({
        title: e.title,
        gameId: testApp.seed.game.id,
        creatorId: testApp.seed.adminUser.id,
        duration: [start, new Date(start.getTime() + 3 * HOUR)],
        guildId: e.guild,
        maxAttendees: e.maxAttendees ?? null,
      })
      .returning(),
    e.title,
  );
  return row.id;
}

/** One non-bench `player` slot taken (fills a `maxAttendees: 1` event). */
async function fillOneSlot(eventId: number): Promise<void> {
  const [signup] = nonEmpty(
    await testApp.db
      .insert(schema.eventSignups)
      .values({ eventId, userId: testApp.seed.adminUser.id })
      .returning(),
    'signup',
  );
  await testApp.db
    .insert(schema.rosterAssignments)
    .values({ eventId, signupId: signup.id, role: 'player', position: 1 });
}

async function setSwitch(on: boolean): Promise<void> {
  await testApp.db
    .insert(schema.guildProfiles)
    .values({ guildId, motdFollowsEvents: on, timezone: 'UTC' })
    .onConflictDoUpdate({
      target: schema.guildProfiles.guildId,
      set: { motdFollowsEvents: on, timezone: 'UTC' },
    });
}

async function storedMotd() {
  const [row] = await testApp.db
    .select({
      motd: schema.guildProfiles.ingameMotd,
      updatedAt: schema.guildProfiles.ingameMotdUpdatedAt,
      updatedBy: schema.guildProfiles.ingameMotdUpdatedBy,
      composed: schema.guildProfiles.ingameMotdComposed,
    })
    .from(schema.guildProfiles)
    .where(eq(schema.guildProfiles.guildId, guildId));
  return row ?? null;
}

beforeAll(async () => {
  testApp = await getTestApp();
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('blizzard');
  await registry.activate('blizzard');
  service = testApp.app.get(GuildMotdEventsService);
  guildId = await insertGuild('Motd Followers');
  otherGuildId = await insertGuild('Motd Neighbours');
});

/** Every test starts with no profile row and no events for either guild (randomized order). */
beforeEach(async () => {
  await testApp.db
    .delete(schema.guildProfiles)
    .where(eq(schema.guildProfiles.guildId, guildId));
  await testApp.db
    .delete(schema.events)
    .where(inArray(schema.events.guildId, [guildId, otherGuildId]));
  await testApp.db
    .delete(schema.events)
    .where(eq(schema.events.title, 'Untagged Open Raid'));
});

describe('recompose (L2)', () => {
  it('switch on: composes the MOTD from this guild’s open events, as the composer (no person)', async () => {
    await insertEvent({ title: 'Molten Core', startInH: 26, guild: guildId });
    await setSwitch(true);
    expect(await service.recompose(guildId)).toBe(true);
    const row = await storedMotd();
    expect(row?.motd).toMatch(
      /^Raids need you! Open spots this week \(times UTC\): \w{3} \d{1,2}(:\d{2})?[ap]m Molten Core \(any role\)\. Sign up: /,
    );
    expect(row?.updatedBy).toBeNull();
    expect(row?.composed).toBe(true);
  });

  it('lists only events tagged to this guild: another guild’s and an untagged event are absent', async () => {
    await insertEvent({ title: 'Our Raid', startInH: 30, guild: guildId });
    await insertEvent({
      title: 'Their Raid',
      startInH: 28,
      guild: otherGuildId,
    });
    await insertEvent({
      title: 'Untagged Open Raid',
      startInH: 27,
      guild: null,
    });
    await setSwitch(true);
    await service.recompose(guildId);
    const motd = (await storedMotd())?.motd ?? '';
    expect(motd).toContain('Our Raid (any role)');
    expect(motd).not.toContain('Their Raid');
    expect(motd).not.toContain('Untagged Open Raid');
  });

  it('a full event is absent; an event past the 7-day window or already started is absent', async () => {
    const full = await insertEvent({
      title: 'Full Raid',
      startInH: 30,
      guild: guildId,
      maxAttendees: 1,
    });
    await fillOneSlot(full);
    await insertEvent({
      title: 'Open Raid',
      startInH: 40,
      guild: guildId,
      maxAttendees: 1,
    });
    await insertEvent({
      title: 'Far Raid',
      startInH: 7 * 24 + 1,
      guild: guildId,
    });
    await insertEvent({
      title: 'Started Raid',
      startInH: -0.2,
      guild: guildId,
    });
    await setSwitch(true);
    await service.recompose(guildId);
    const motd = (await storedMotd())?.motd ?? '';
    expect(motd).toContain('Open Raid (any role)');
    expect(motd).not.toContain('Full Raid');
    expect(motd).not.toContain('Far Raid');
    expect(motd).not.toContain('Started Raid');
  });

  it('nothing open: the opener and the sign-up address', async () => {
    await setSwitch(true);
    await service.recompose(guildId);
    expect((await storedMotd())?.motd).toMatch(
      /^Raids need you! Sign up: \S+$/,
    );
  });

  it('a repeat recompose with the same result writes nothing (updated_at unchanged)', async () => {
    await insertEvent({ title: 'Steady Raid', startInH: 50, guild: guildId });
    await setSwitch(true);
    expect(await service.recompose(guildId)).toBe(true);
    const first = await storedMotd();
    expect(await service.recompose(guildId)).toBe(false);
    const second = await storedMotd();
    expect(second?.updatedAt?.toISOString()).toBe(
      first?.updatedAt?.toISOString(),
    );
    expect(second?.motd).toBe(first?.motd);
  });

  it('switch off: recompose writes nothing (no profile row is created either)', async () => {
    await insertEvent({ title: 'Quiet Raid', startInH: 30, guild: guildId });
    expect(await service.recompose(guildId)).toBe(false);
    expect(await storedMotd()).toBeNull();
    await setSwitch(false);
    expect(await service.recompose(guildId)).toBe(false);
    expect((await storedMotd())?.motd).toBeNull();
  });

  it('preview composes without writing', async () => {
    await insertEvent({ title: 'Preview Raid', startInH: 30, guild: guildId });
    expect(await service.preview(guildId)).toContain('Preview Raid (any role)');
    expect(await storedMotd()).toBeNull();
  });
});

// L3 (next layer): PUT `motdEvents` block — editor 200, member 403, non-wow
// 404, bad timezone / `|` opener 400, `enabled: true` with a changed `motd`
// 400, 409 MOTD_FOLLOWS_EVENTS on manual MOTD save / Adopt while on, and the
// `motdEvents` DTO (editors only) incl. `inGameBehind` — add a
// `describe('PUT ingame-text motdEvents (L3)', …)` here.
