/**
 * ROK-2412 — the go-live announcer, end to end over HTTP: the DEMO fixture
 * `POST /admin/test/twitch/went-live` emits the same event the poll emits and
 * answers `200 { emitted: true }` after the listener finished. Real DB, the
 * harness Redis, and `DiscordBotClientService` spied on the app instance (bot
 * connected, guild id, `sendEmbed` captured).
 *
 * TDD: written before the announcer exists. Routes, purposes and Redis keys
 * are string literals, so the file compiles today and fails on its own
 * assertions until L2 lands. Every "nothing is posted" case also asserts the
 * fixture answered `200 { emitted: true }` and, where it costs one call, a
 * positive control in the same test — a missing route can never satisfy it.
 *
 * Covers AC2 (one embed in the chosen channel, content), AC3 (unverified,
 * opted out, twitchUserId mismatch, deactivated), AC4 (dedupe + key TTL), AC5
 * (plugin inactive, bot offline, no channel set, a failing channel) and AC6
 * (opt-out then a new stream id).
 *
 * ROK-2415: the channel is the Stream Announcements Channel setting (written
 * with the same helper the admin route uses), not a `stream-announcements`
 * binding; a legacy binding row alone never posts.
 *
 * Lifecycle per TESTING.md: `getTestApp()` once, `truncateAllTables()` in
 * `beforeEach`, no `afterAll` truncate.
 */
import type Redis from 'ioredis';
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { SettingsService } from '../../../settings/settings.service';
import { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { setStreamAnnounceChannel } from './stream-announce-channel.helpers';

const FIXTURE = '/admin/test/twitch/went-live';
const OFFLINE_FIXTURE = '/admin/test/twitch/went-offline';
const GUILD = 'rok2412-announce-guild';
const CH_A = 'rok2412-stream-a';
const CH_B = 'rok2412-stream-b';
const STREAM = 'stream-announcements';
const TW_ID = 'tw-streamer-1';
const LOGIN = 'streamer_one';
const ORIGINAL_DEMO_MODE = process.env.DEMO_MODE;

let testApp: TestApp;
let redis: Redis;
let adminToken: string;
let client: DiscordBotClientService;
let sendSpy: jest.SpiedFunction<DiscordBotClientService['sendEmbed']>;
let editSpy: jest.SpiedFunction<DiscordBotClientService['editEmbed']>;
let connectedSpy: jest.SpiedFunction<DiscordBotClientService['isConnected']>;
let streamer: { id: number; username: string };

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const claimKey = (streamId: string, channelId: string) =>
  `twitch:announce:${streamId}:${channelId}`;

async function makeUser(name: string) {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `local:${name}`, username: name, role: 'member' })
      .returning({ id: schema.users.id }),
    `user ${name}`,
  );
  return { id: u.id, username: name };
}

async function seedLink(
  userId: number,
  o: { verified?: boolean; optIn?: boolean; twitchUserId?: string } = {},
): Promise<void> {
  const verified = o.verified ?? true;
  await testApp.db.insert(schema.userStreamLinks).values({
    userId,
    platform: 'twitch',
    handle: LOGIN,
    twitchUserId: verified ? (o.twitchUserId ?? TW_ID) : null,
    verifiedAt: verified ? new Date('2026-12-01T00:00:00Z') : null,
    announceOptIn: o.optIn ?? true,
  });
}

/** ROK-2415: choose the go-live channel (the admin setting). */
async function setChannel(channelId: string | null): Promise<void> {
  await setStreamAnnounceChannel(testApp.app.get(SettingsService), channelId);
}

/** A legacy `stream-announcements` binding row (no longer read). */
async function insertLegacyStreamRow(channelId: string): Promise<void> {
  await testApp.db.insert(schema.channelBindings).values({
    guildId: GUILD,
    channelId,
    channelType: 'text',
    bindingPurpose: STREAM,
    gameId: null,
    recurrenceGroupId: null,
    config: {},
  });
}

interface WentLive {
  userId: number;
  twitchUserId: string;
  login: string;
  displayName: string;
  streamId: string;
  startedAt: string;
  title: string;
  gameName: string;
  gameId?: string;
}

function payload(streamId: string, over: Partial<WentLive> = {}): WentLive {
  return {
    userId: streamer.id,
    twitchUserId: TW_ID,
    login: LOGIN,
    displayName: 'Streamer_One',
    streamId,
    startedAt: '2026-12-05T18:00:00Z',
    title: 'Raid night: Molten Core',
    gameName: 'World of Warcraft',
    ...over,
  };
}

/** Fire the fixture; asserts the documented `200 { emitted: true }`. */
async function wentLive(body: WentLive): Promise<void> {
  const res = await testApp.request
    .post(FIXTURE)
    .set(auth(adminToken))
    .send(body);
  expect({ status: res.status, body: res.body as unknown }).toEqual({
    status: 200,
    body: { emitted: true },
  });
}

/** ROK-2462: fire went-offline for a stream the fixture announced. */
async function wentOffline(body: WentLive): Promise<void> {
  const { userId, twitchUserId, login, displayName, streamId, startedAt } =
    body;
  const res = await testApp.request
    .post(OFFLINE_FIXTURE)
    .set(auth(adminToken))
    .send({ userId, twitchUserId, login, displayName, streamId, startedAt });
  expect({ status: res.status, body: res.body as unknown }).toEqual({
    status: 200,
    body: { emitted: true },
  });
}

const sentChannels = () => sendSpy.mock.calls.map((c) => c[0]).sort();

async function announceKeys(): Promise<string[]> {
  return (await redis.keys('twitch:announce:*')).sort();
}

async function setDemoMode(on: boolean): Promise<void> {
  process.env.DEMO_MODE = on ? 'true' : 'false';
  await testApp.app.get(SettingsService).setDemoMode(on);
}

async function setPluginActive(active: boolean): Promise<void> {
  const res = await testApp.request
    .post(`/admin/plugins/twitch/${active ? 'activate' : 'deactivate'}`)
    .set(auth(adminToken));
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  testApp = await getTestApp();
  redis = testApp.app.get<Redis>(REDIS_CLIENT);
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  const stale = await redis.keys('twitch:announce*');
  if (stale.length > 0) await redis.del(...stale);
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('twitch');
  await registry.activate('twitch');
  await setDemoMode(true);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  client = testApp.app.get(DiscordBotClientService);
  connectedSpy = jest.spyOn(client, 'isConnected').mockReturnValue(true);
  jest.spyOn(client, 'getGuildId').mockReturnValue(GUILD);
  // Precedent: lineups-private-notifications.integration.spec.ts — a
  // discord.js Message cannot be built outside a live client.
  sendSpy = jest
    .spyOn(client, 'sendEmbed')
    .mockResolvedValue({ id: 'mock-stream-msg' } as never);
  editSpy = jest
    .spyOn(client, 'editEmbed')
    .mockResolvedValue({ id: 'mock-stream-msg' } as never);
  streamer = await makeUser('stream-announce-alice');
});

afterEach(async () => {
  jest.restoreAllMocks();
  await testApp.app.get(SettingsService).setDemoMode(false);
  if (ORIGINAL_DEMO_MODE === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = ORIGINAL_DEMO_MODE;
});

describe('went-live → one embed in the chosen channel (AC2, AC4)', () => {
  it('an eligible streamer with the channel set gets exactly one post, in that channel', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);

    await wentLive(payload('s-100'));

    expect(sentChannels()).toEqual([CH_A]);
    for (const [, embed] of sendSpy.mock.calls) {
      const json = embed.toJSON();
      expect(JSON.stringify(json)).toContain(streamer.username);
      expect(json.title).toBe('Raid night: Molten Core');
      expect(json.url).toBe(`https://www.twitch.tv/${LOGIN}`);
      expect(json.author?.name).toBe('▸ LIVE · Twitch');
      expect(json.description).toBe(
        `**${streamer.username}** is streaming **World of Warcraft**`,
      );
      expect(json.fields).toBeUndefined();
      expect(json.image?.url).toContain(`live_user_${LOGIN}-640x360.jpg`);
    }
  });

  it('the same streamId again posts nothing more; the claim key has a TTL in (0, 72000]', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);

    await wentLive(payload('s-200'));
    expect(sendSpy).toHaveBeenCalledTimes(1);
    await wentLive(payload('s-200'));
    await wentLive(payload('s-200'));

    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(await announceKeys()).toEqual([claimKey('s-200', CH_A)]);
    const ttl = await redis.ttl(claimKey('s-200', CH_A));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(72000);
  });
});

describe('never announced (AC3, AC6)', () => {
  it('opted out + a NEW streamId → nothing; opted in again + another id → posts', async () => {
    await seedLink(streamer.id, { optIn: false });
    await setChannel(CH_A);

    await wentLive(payload('s-400'));
    expect(sendSpy).not.toHaveBeenCalled();
    expect(await announceKeys()).toEqual([]);

    await testApp.db
      .update(schema.userStreamLinks)
      .set({ announceOptIn: true })
      .where(eq(schema.userStreamLinks.userId, streamer.id));
    await wentLive(payload('s-401'));
    expect(sentChannels()).toEqual([CH_A]);
  });

  it('an unverified link → nothing, even when opted in; a verified peer posts', async () => {
    await seedLink(streamer.id, { verified: false, optIn: true });
    await setChannel(CH_A);

    await wentLive(payload('s-500'));
    expect(sendSpy).not.toHaveBeenCalled();

    const peer = await makeUser('stream-announce-peer');
    await seedLink(peer.id, { twitchUserId: 'tw-peer-1' });
    await wentLive(
      payload('s-501', { userId: peer.id, twitchUserId: 'tw-peer-1' }),
    );
    expect(sentChannels()).toEqual([CH_A]);
  });

  it('a twitchUserId that does not match the stored one → nothing; the matching id posts', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);

    await wentLive(payload('s-600', { twitchUserId: 'tw-someone-else' }));
    expect(sendSpy).not.toHaveBeenCalled();
    expect(await announceKeys()).toEqual([]);

    await wentLive(payload('s-601'));
    expect(sentChannels()).toEqual([CH_A]);
  });

  it('a deactivated user → nothing; reactivated + new id → posts', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);
    await testApp.db
      .update(schema.users)
      .set({ deactivatedAt: new Date() })
      .where(eq(schema.users.id, streamer.id));

    await wentLive(payload('s-700'));
    expect(sendSpy).not.toHaveBeenCalled();

    await testApp.db
      .update(schema.users)
      .set({ deactivatedAt: null })
      .where(eq(schema.users.id, streamer.id));
    await wentLive(payload('s-701'));
    expect(sentChannels()).toEqual([CH_A]);
  });
});

describe('quiet failure (AC5)', () => {
  it('plugin inactive → nothing and no claim key; active again + same id → posts', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);
    await setPluginActive(false);
    try {
      await wentLive(payload('s-800'));
      expect(sendSpy).not.toHaveBeenCalled();
      expect(await announceKeys()).toEqual([]);
    } finally {
      await setPluginActive(true);
    }

    await wentLive(payload('s-800'));
    expect(sentChannels()).toEqual([CH_A]);
  });

  it('bot offline → nothing and no claim key; online again + same id → posts', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);
    connectedSpy.mockReturnValue(false);

    await wentLive(payload('s-900'));
    expect(sendSpy).not.toHaveBeenCalled();
    expect(await announceKeys()).toEqual([]);

    connectedSpy.mockReturnValue(true);
    await wentLive(payload('s-900'));
    expect(sentChannels()).toEqual([CH_A]);
  });

  it('no channel set → 200 and nothing; once set, a new id posts', async () => {
    await seedLink(streamer.id);

    await wentLive(payload('s-1000'));
    expect(sendSpy).not.toHaveBeenCalled();
    expect(await announceKeys()).toEqual([]);

    await setChannel(CH_A);
    await wentLive(payload('s-1001'));
    expect(sentChannels()).toEqual([CH_A]);
  });

  it('sendEmbed rejecting → A’s claim is released, fixture 200; a working channel then posts', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);
    sendSpy.mockImplementation((channelId) =>
      channelId === CH_A
        ? Promise.reject(new Error('Unknown Channel (10003)'))
        : Promise.resolve({ id: 'mock-stream-msg' } as never),
    );

    await wentLive(payload('s-1100'));

    expect(sentChannels()).toEqual([CH_A]);
    expect(await redis.exists(claimKey('s-1100', CH_A))).toBe(0);

    await setChannel(CH_B);
    await wentLive(payload('s-1101'));
    expect(sentChannels()).toEqual([CH_A, CH_B].sort());
    expect(await redis.exists(claimKey('s-1101', CH_B))).toBe(1);
  });
});

/**
 * ROK-2415 — the channel comes from the Stream Announcements Channel setting
 * (`PUT /plugins/twitch/admin/stream-announce-channel`), not from bindings.
 * Ruling 2: no channel set ⇒ nothing posts, even with a legacy stream row.
 */
describe('ROK-2415 — channel from the setting (AC3, AC4)', () => {
  const SETTING = '/plugins/twitch/admin/stream-announce-channel';
  const CH_SET = '241500000000000001';

  async function putChannel(channelId: string | null): Promise<void> {
    const res = await testApp.request
      .put(SETTING)
      .set(auth(adminToken))
      .send({ channelId });
    expect(res.status).toBe(200);
  }

  it('no channel set → went-live posts nothing and claims nothing, even with a legacy stream row', async () => {
    await seedLink(streamer.id);
    await insertLegacyStreamRow(CH_A);
    await putChannel(null);

    await wentLive(payload('s-2415-1'));

    expect(sendSpy).not.toHaveBeenCalled();
    expect(await announceKeys()).toEqual([]);
  });

  it('channel set via the setting, no binding row → posts exactly once, in that channel', async () => {
    await seedLink(streamer.id);
    await putChannel(CH_SET);
    try {
      await wentLive(payload('s-2415-2'));
      await wentLive(payload('s-2415-2'));

      expect(sentChannels()).toEqual([CH_SET]);
      expect(await announceKeys()).toEqual([claimKey('s-2415-2', CH_SET)]);
    } finally {
      await putChannel(null);
    }
  });
});

describe('ROK-2462 — the card ends, re-opens, and shows the library cover', () => {
  it('went-offline edits the same message to ENDED; a restart flips it back to LIVE with no second post', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);
    const first = payload('s-900');

    await wentLive(first);
    await wentOffline(first);

    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(editSpy).toHaveBeenCalledTimes(1);
    const [channel, messageId, endedEmbed, endedRow] = nonEmpty(
      editSpy.mock.calls,
      'ended edit',
    )[0];
    expect([channel, messageId]).toEqual([CH_A, 'mock-stream-msg']);
    expect(endedRow).toBeUndefined();
    const ended = endedEmbed.toJSON();
    expect(ended.author?.name).toMatch(/^■ ENDED · Twitch · /);
    expect(ended.description).toBe(
      `**${streamer.username}** was streaming **World of Warcraft**`,
    );
    expect(ended.image).toBeUndefined();
    const ttl = await redis.ttl(`twitch:announce-post:${streamer.id}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(1800);

    await wentLive(payload('s-901', { title: 'Back again' }));

    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(editSpy).toHaveBeenCalledTimes(2);
    const reopened = nonEmpty(editSpy.mock.calls, 're-open edit')[1];
    expect(reopened?.[1]).toBe('mock-stream-msg');
    expect(reopened?.[2].toJSON().author?.name).toBe('▸ LIVE · Twitch');
    expect(reopened?.[2].toJSON().title).toBe('Back again');
    expect(reopened?.[3]).toBeDefined();
  });

  it('a went-offline for a stream that was never announced edits nothing', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);

    await wentOffline(payload('s-910'));
    expect(editSpy).not.toHaveBeenCalled();

    await wentLive(payload('s-911'));
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('a category that matches a library game by twitch_game_id shows its cover; no match shows none', async () => {
    await seedLink(streamer.id);
    await setChannel(CH_A);
    await testApp.db.insert(schema.games).values({
      name: 'ROK-2462 Cover Game',
      slug: 'rok-2462-cover-game',
      coverUrl: 'https://images.example/rok-2462-cover.jpg',
      twitchGameId: '246200',
    });

    await wentLive(payload('s-920', { gameId: '246200' }));
    await wentOffline(payload('s-920'));
    await wentLive(payload('s-921', { gameId: '999999' }));

    const thumbs = sendSpy.mock.calls.map(
      ([, embed]) => embed.toJSON().thumbnail?.url ?? null,
    );
    // s-921 re-opens the s-920 post (inside the window), so it is an edit.
    expect(thumbs).toEqual(['https://images.example/rok-2462-cover.jpg']);
    const reopened = nonEmpty(editSpy.mock.calls, 'edits')[1];
    expect(reopened?.[2].toJSON().thumbnail).toBeUndefined();
  });
});
