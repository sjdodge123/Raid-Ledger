/**
 * ROK-2458 — the MOTD follows this week's events, against a real database.
 * L2: `GuildMotdEventsService.recompose` (switch on composes; only events
 * tagged to THIS guild are listed — never another guild's nor an untagged
 * one; a full event is absent; an unchanged result writes nothing; switch off
 * writes nothing). L3: the PUT `motdEvents` block (guards, 400/409 gates,
 * switch on composes in the request, off keeps the text) and the editor-only
 * `motdEvents` DTO block incl. `inGameBehind`.
 */
import * as bcrypt from 'bcrypt';
import { eq, inArray } from 'drizzle-orm';
import { loginAsAdmin } from '../../../common/testing/integration-helpers';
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

async function insertGuild(
  name: string,
  kind: 'wow_guild' | 'game_community' = 'wow_guild',
): Promise<number> {
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: testApp.seed.game.id,
        kind,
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
    expect(second?.composed).toBe(true);
  });

  it('a role filling drops the event from a composed MOTD; the slot opening again brings it back', async () => {
    const t0 = Date.now();
    const at = (min: number) => new Date(t0 + min * 60_000);
    const raid = await insertEvent({
      title: 'Last Slot Raid',
      startInH: 30,
      guild: guildId,
      maxAttendees: 1,
    });
    await setSwitch(true);
    expect(await service.recompose(guildId, at(0))).toBe(true);
    const open = await storedMotd();
    expect(open?.motd).toContain('Last Slot Raid (any role)');

    await fillOneSlot(raid);
    expect(await service.recompose(guildId, at(1))).toBe(true);
    const filled = await storedMotd();
    expect(filled?.motd).not.toContain('Last Slot Raid');
    expect(filled?.updatedAt?.toISOString()).toBe(at(1).toISOString());
    expect(filled?.updatedBy).toBeNull();
    expect(filled?.composed).toBe(true);

    await testApp.db
      .delete(schema.rosterAssignments)
      .where(eq(schema.rosterAssignments.eventId, raid));
    await testApp.db
      .delete(schema.eventSignups)
      .where(eq(schema.eventSignups.eventId, raid));
    expect(await service.recompose(guildId, at(2))).toBe(true);
    const reopened = await storedMotd();
    expect(reopened?.motd).toContain('Last Slot Raid (any role)');
    expect(reopened?.updatedAt?.toISOString()).toBe(at(2).toISOString());
  });

  it('switch on over an equal manual text: only the composed flag flips (updated_at/by untouched)', async () => {
    await insertEvent({ title: 'Equal Raid', startInH: 50, guild: guildId });
    await setSwitch(true);
    const composedText = (await service.preview(guildId)) ?? '';
    const manualAt = new Date('2026-01-02T03:04:05.000Z');
    await testApp.db
      .update(schema.guildProfiles)
      .set({
        ingameMotd: composedText,
        ingameMotdUpdatedAt: manualAt,
        ingameMotdUpdatedBy: testApp.seed.adminUser.id,
        ingameMotdComposed: false,
      })
      .where(eq(schema.guildProfiles.guildId, guildId));
    expect(await service.recompose(guildId)).toBe(false);
    const row = await storedMotd();
    expect(row).toEqual({
      motd: composedText,
      updatedAt: manualAt,
      updatedBy: testApp.seed.adminUser.id,
      composed: true,
    });
    expect(await service.recompose(guildId)).toBe(false);
    expect((await storedMotd())?.updatedAt?.toISOString()).toBe(
      manualAt.toISOString(),
    );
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

describe('PUT ingame-text motdEvents (L3)', () => {
  const BASE = '/plugins/wow/guilds';
  type Actor = 'editor' | 'plain' | 'admin';
  const tokens = {} as Record<Actor, string>;
  let communityId: number;

  const DEFAULT_OPENER = 'Raids need you!';
  const block = (over: Record<string, unknown> = {}) => ({
    enabled: true,
    opener: DEFAULT_OPENER,
    timezone: 'UTC',
    ...over,
  });

  /** A local-login guild member (with a character); returns the member id. */
  async function seedMember(who: 'editor' | 'plain'): Promise<number> {
    const email = `motd-${who}@guild-motd-events.test`;
    const [user] = nonEmpty(
      await testApp.db
        .insert(schema.users)
        .values({
          discordId: `local:${email}`,
          username: `motd-${who}`,
          role: 'member',
        })
        .returning(),
      'user',
    );
    await testApp.db.insert(schema.localCredentials).values({
      email,
      passwordHash: await bcrypt.hash('TestPassword123!', 4),
      userId: user.id,
    });
    const guid = `Player-1-motdevents-${who}`;
    await testApp.db.insert(schema.characters).values({
      userId: user.id,
      gameId: testApp.seed.game.id,
      name: `motdevents${who}`,
      addonGuid: guid,
      role: 'dps',
      isMain: true,
    });
    const res = await testApp.request
      .post('/auth/local')
      .send({ email, password: 'TestPassword123!' });
    tokens[who] = res.body.access_token as string;
    const [member] = nonEmpty(
      await testApp.db
        .insert(schema.guildMembers)
        .values({
          guildId,
          guid,
          characterName: `motdevents${who}`,
          rankIndex: 3,
          rankName: 'Rank 3',
          source: 'addon_import',
          lastSeenAt: SNAP,
          ledgerlinkSeenAt: SNAP,
        })
        .returning(),
      'member',
    );
    return member.id;
  }

  const url = (id: number, suffix = '') => `${BASE}/${id}/ingame-text${suffix}`;
  const auth = (who: Actor) => `Bearer ${tokens[who]}`;
  const get = (who: Actor) =>
    testApp.request.get(url(guildId)).set('Authorization', auth(who));
  const put = (who: Actor, body: object, id = guildId) =>
    testApp.request.put(url(id)).set('Authorization', auth(who)).send(body);

  /** A MOTD report as `applyGuildGameText` stores it. */
  async function reportMotd(text: string | null, at: Date): Promise<void> {
    const values = { gameMotd: text, gameMotdReportedAt: at };
    await testApp.db
      .insert(schema.guildProfiles)
      .values({ guildId, ...values })
      .onConflictDoUpdate({
        target: schema.guildProfiles.guildId,
        set: values,
      });
  }

  /** A hand-written MOTD saved through the endpoint (switch off). */
  async function manualMotd(text: string): Promise<string> {
    const res = await put('editor', { motd: text, baseMotdUpdatedAt: null });
    expect(res.status).toBe(200);
    return res.body.motd.updatedAt as string;
  }

  beforeAll(async () => {
    communityId = await insertGuild('Motd Community', 'game_community');
    const editorMember = await seedMember('editor');
    await seedMember('plain');
    await testApp.db
      .insert(schema.guildEditors)
      .values({ guildId, kind: 'member', guildMemberId: editorMember });
    tokens.admin = await loginAsAdmin(testApp.request, testApp.seed);
  });

  describe('guards and validation', () => {
    it('editor: a body with only the block is a 200 that saves the settings', async () => {
      const res = await put('editor', {
        motdEvents: block({ enabled: false, opener: 'Come raid' }),
      });
      expect(res.status).toBe(200);
      expect(res.body.motdEvents).toMatchObject({
        enabled: false,
        opener: 'Come raid',
        timezone: 'UTC',
        effectiveTimezone: 'UTC',
        timezoneAbbr: 'UTC',
        defaultTimezoneAbbr: expect.any(String),
        inGameBehind: false,
      });
      expect(res.body.motdEvents.preview).toMatch(/^Come raid Sign up: /);
      const [row] = await testApp.db
        .select({
          follows: schema.guildProfiles.motdFollowsEvents,
          opener: schema.guildProfiles.motdEventsOpener,
        })
        .from(schema.guildProfiles)
        .where(eq(schema.guildProfiles.guildId, guildId));
      expect(row).toEqual({ follows: false, opener: 'Come raid' });
    });

    it('the default opener is stored as NULL', async () => {
      await put('editor', { motdEvents: block({ enabled: false }) });
      const [row] = await testApp.db
        .select({ opener: schema.guildProfiles.motdEventsOpener })
        .from(schema.guildProfiles)
        .where(eq(schema.guildProfiles.guildId, guildId));
      expect(row?.opener).toBeNull();
    });

    it('a plain member is a 403', async () => {
      const res = await put('plain', { motdEvents: block() });
      expect(res.status).toBe(403);
    });

    it('a non-wow hub is a 404', async () => {
      const res = await put('admin', { motdEvents: block() }, communityId);
      expect(res.status).toBe(404);
    });

    it('a bad timezone or a | in the opener is a 400 keyed on motdEvents', async () => {
      const tz = await put('editor', {
        motdEvents: block({ timezone: 'Mars/Olympus' }),
      });
      expect(tz.status).toBe(400);
      expect(tz.body.motdEvents).toBeDefined();
      const pipe = await put('editor', {
        motdEvents: block({ opener: 'Raid |cffnow' }),
      });
      expect(pipe.status).toBe(400);
      expect(pipe.body.motdEvents).toBeDefined();
    });

    it('enabled: true with a changed motd is a 400 keyed on motd, nothing saved', async () => {
      const res = await put('editor', {
        motd: 'Hand written',
        baseMotdUpdatedAt: null,
        motdEvents: block(),
      });
      expect(res.status).toBe(400);
      expect(res.body.motd).toBeDefined();
      expect(await storedMotd()).toBeNull();
    });

    it('a body without the block behaves as today', async () => {
      const res = await put('editor', {
        motd: 'Raid at 8',
        baseMotdUpdatedAt: null,
      });
      expect(res.status).toBe(200);
      expect(res.body.motd).toMatchObject({ text: 'Raid at 8' });
      expect('composed' in res.body.motd).toBe(false);
      expect(res.body.motdEvents).toMatchObject({
        enabled: false,
        inGameBehind: false,
      });
      expect((await storedMotd())?.composed).toBe(false);
    });
  });

  describe('switch on / off', () => {
    it('turning it on composes the MOTD in the same request (composed, no person)', async () => {
      await insertEvent({ title: 'Switch Raid', startInH: 30, guild: guildId });
      await manualMotd('Old hand-written text');
      const res = await put('editor', { motdEvents: block() });
      expect(res.status).toBe(200);
      expect(res.body.motd.composed).toBe(true);
      expect(res.body.motd.updatedBy).toBeNull();
      expect(res.body.motd.text).toContain('Switch Raid (any role)');
      expect(res.body.motdEvents.enabled).toBe(true);
      expect(res.body.motdEvents.preview).toBe(res.body.motd.text);
    });

    it('changing only the opener while on recomposes', async () => {
      await put('editor', { motdEvents: block() });
      const res = await put('editor', {
        motdEvents: block({ opener: 'Come raid with us' }),
      });
      expect(res.status).toBe(200);
      expect(res.body.motd.text).toMatch(/^Come raid with us /);
    });

    it('while on: a manual motd save is a 409 MOTD_FOLLOWS_EVENTS; info still saves', async () => {
      const on = await put('editor', { motdEvents: block() });
      const res = await put('editor', {
        motd: 'Hand written',
        baseMotdUpdatedAt: on.body.motd.updatedAt as string,
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('MOTD_FOLLOWS_EVENTS');
      expect((await storedMotd())?.motd).toBe(on.body.motd.text);
      const info = await put('editor', {
        info: 'Guild info',
        baseInfoUpdatedAt: null,
      });
      expect(info.status).toBe(200);
      expect(info.body.info.text).toBe('Guild info');
    });

    it('while on: Adopt on motd is a 409 MOTD_FOLLOWS_EVENTS', async () => {
      const on = await put('editor', { motdEvents: block() });
      const reportedAt = new Date(Date.now() + 60_000);
      await reportMotd('In-game text', reportedAt);
      const seen = await get('editor');
      const res = await testApp.request
        .post(url(guildId, '/motd/adopt'))
        .set('Authorization', auth('editor'))
        .send({
          baseUpdatedAt: on.body.motd.updatedAt as string,
          gameReportedAt: seen.body.game.motd.gameReportedAt as string,
        });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('MOTD_FOLLOWS_EVENTS');
      expect((await storedMotd())?.motd).toBe(on.body.motd.text);
    });

    it('turning it off keeps the text; a manual save then works and clears composed', async () => {
      const on = await put('editor', { motdEvents: block() });
      const offRes = await put('editor', {
        motdEvents: block({ enabled: false }),
      });
      expect(offRes.status).toBe(200);
      expect(offRes.body.motd.text).toBe(on.body.motd.text);
      expect(offRes.body.motd.updatedAt).toBe(on.body.motd.updatedAt);
      const res = await put('editor', {
        motd: 'Back to hand-written',
        baseMotdUpdatedAt: offRes.body.motd.updatedAt as string,
      });
      expect(res.status).toBe(200);
      expect(res.body.motd.text).toBe('Back to hand-written');
      expect('composed' in res.body.motd).toBe(false);
      expect((await storedMotd())?.composed).toBe(false);
    });
  });

  describe('the motdEvents DTO block', () => {
    it('an editor gets motdEvents + inGameBehind; a member gets neither motdEvents nor game', async () => {
      await put('editor', { motdEvents: block() });
      const editor = await get('editor');
      expect(editor.body.motdEvents).toMatchObject({
        enabled: true,
        inGameBehind: true,
      });
      const member = await get('plain');
      expect(member.status).toBe(200);
      expect('motdEvents' in member.body).toBe(false);
      expect('game' in member.body).toBe(false);
      expect(member.body.motd.composed).toBe(true);
    });

    it('a game report equal to the hub text clears inGameBehind', async () => {
      const on = await put('editor', { motdEvents: block() });
      await reportMotd('Something else', new Date(Date.now() - 60_000));
      expect((await get('editor')).body.motdEvents.inGameBehind).toBe(true);
      await reportMotd(on.body.motd.text as string, new Date());
      const res = await get('editor');
      expect(res.body.motdEvents.inGameBehind).toBe(false);
      expect(res.body.game.motd.changedInGame).toBe(false);
    });

    it('while on, a newer differing report is changedInGame (not behind)', async () => {
      await put('editor', { motdEvents: block() });
      await reportMotd('Typed in game', new Date(Date.now() + 60_000));
      const res = await get('editor');
      expect(res.body.game.motd.changedInGame).toBe(true);
      expect(res.body.motdEvents.inGameBehind).toBe(false);
    });
  });
});
