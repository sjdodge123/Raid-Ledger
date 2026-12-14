import { EmbedBuilder } from 'discord.js';
import type Redis from 'ioredis';
import type { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import type { SettingsService } from '../../../settings/settings.service';
import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type {
  TwitchWentLiveEvent,
  TwitchWentOfflineEvent,
} from '../live/twitch-live.types';
import {
  ANNOUNCE_CLAIM_TTL_SECONDS,
  announceClaimKey,
} from './stream-announce.dedupe';
import {
  REOPEN_WINDOW_SECONDS,
  streamPostKey,
  type StreamPostRecord,
} from './stream-announce.post-store';
import { getStreamAnnounceChannel } from './stream-announce-channel.helpers';
import {
  authorAvatarUrl,
  eligibleAuthor,
  loadAnnounceEligibility,
  loadLibraryCover,
  type AnnounceDb,
  type AnnounceLinkRow,
} from './stream-announce.queries';
import { StreamAnnounceService } from './stream-announce.service';

jest.mock('./stream-announce.queries', () => ({
  ...jest.requireActual<object>('./stream-announce.queries'),
  loadAnnounceEligibility: jest.fn(),
  loadLibraryCover: jest.fn(),
}));
// ROK-2415: the channel comes from the Stream Announcements Channel setting.
jest.mock('./stream-announce-channel.helpers', () => ({
  getStreamAnnounceChannel: jest.fn(),
}));
const loadRow = jest.mocked(loadAnnounceEligibility);
const loadChannel = jest.mocked(getStreamAnnounceChannel);
const loadCover = jest.mocked(loadLibraryCover);

const event: TwitchWentLiveEvent = {
  userId: 7,
  twitchUserId: 'tw-1',
  login: 'streamer_one',
  displayName: 'Streamer_One',
  streamId: 's-1',
  startedAt: '2026-12-05T18:00:00Z',
  title: 'Raid night',
  gameName: 'WoW',
  gameId: '18122',
  verified: true,
};
const offline: TwitchWentOfflineEvent = {
  userId: 7,
  twitchUserId: 'tw-1',
  login: 'streamer_one',
  displayName: 'Streamer_One',
  streamId: 's-1',
  startedAt: '2026-12-05T18:00:00Z',
};
const goodRow: AnnounceLinkRow = {
  username: 'alice',
  displayName: null,
  deactivatedAt: null,
  verifiedAt: new Date('2026-12-01T00:00:00Z'),
  twitchUserId: 'tw-1',
  announceOptIn: true,
  discordId: '123456789012345678',
  avatar: 'a'.repeat(32),
  customAvatarUrl: null,
};

/** A Map-backed stand-in for the four Redis calls the announcer makes. */
function fakeRedis() {
  const store = new Map<string, string>();
  const set = jest.fn(
    (key: string, value: string, _ex: 'EX', _ttl: number, nx?: 'NX') => {
      if (nx === 'NX' && store.has(key)) return Promise.resolve(null);
      store.set(key, value);
      return Promise.resolve('OK');
    },
  );
  const get = jest.fn((key: string) => Promise.resolve(store.get(key) ?? null));
  const del = jest.fn((key: string) =>
    Promise.resolve(store.delete(key) ? 1 : 0),
  );
  return { store, set, get, del };
}

function setup() {
  const isActive = jest.fn().mockReturnValue(true);
  const client = {
    isConnected: jest.fn().mockReturnValue(true),
    getGuildId: jest.fn().mockReturnValue('g-1'),
    sendEmbed: jest.fn().mockResolvedValue({ id: 'm-1' }),
    editEmbed: jest.fn().mockResolvedValue({ id: 'm-1' }),
  };
  const redis = fakeRedis();
  const settings = {
    getBranding: jest.fn().mockResolvedValue({ communityName: 'GamerNight' }),
    getDefaultTimezone: jest.fn().mockResolvedValue('UTC'),
  };
  const svc = new StreamAnnounceService(
    { isActive } as unknown as PluginRegistryService,
    client as unknown as DiscordBotClientService,
    {} as AnnounceDb,
    redis as unknown as Redis,
    settings as unknown as SettingsService,
  );
  const post = (): StreamPostRecord | null => {
    const raw = redis.store.get(streamPostKey(7));
    return raw === undefined ? null : (JSON.parse(raw) as StreamPostRecord);
  };
  return { svc, isActive, client, redis, post };
}

/** The embed JSON of call `n` of a send/edit mock (`at` = its argument index). */
function embedOf(mock: jest.Mock, n: number, at: number) {
  const embed: unknown = mock.mock.calls[n]?.[at];
  if (!(embed instanceof EmbedBuilder)) throw new Error('no embed in call');
  return embed.toJSON();
}

beforeEach(() => {
  jest.clearAllMocks();
  loadRow.mockResolvedValue(goodRow);
  loadChannel.mockResolvedValue('c-a');
  loadCover.mockResolvedValue('https://cdn.example/cover.jpg');
});

describe('StreamAnnounceService eligibility order', () => {
  it('plugin inactive → no bot check, no DB query, no Redis', async () => {
    const t = setup();
    t.isActive.mockReturnValue(false);
    await t.svc.announce(event);
    expect(t.client.isConnected).not.toHaveBeenCalled();
    expect(loadRow).not.toHaveBeenCalled();
    expect(t.redis.set).not.toHaveBeenCalled();
  });

  it('bot offline → no DB query, no Redis, no send', async () => {
    const t = setup();
    t.client.isConnected.mockReturnValue(false);
    await t.svc.announce(event);
    expect(loadRow).not.toHaveBeenCalled();
    expect(t.redis.set).not.toHaveBeenCalled();
    expect(t.client.sendEmbed).not.toHaveBeenCalled();
  });

  it('no guild id → no DB query', async () => {
    const t = setup();
    t.client.getGuildId.mockReturnValue(null);
    await t.svc.announce(event);
    expect(loadRow).not.toHaveBeenCalled();
  });

  it('ineligible link → no channel query, no claim, no send', async () => {
    const t = setup();
    loadRow.mockResolvedValue(null);
    await t.svc.announce(event);
    expect(loadChannel).not.toHaveBeenCalled();
    expect(t.redis.set).not.toHaveBeenCalled();
    expect(t.client.sendEmbed).not.toHaveBeenCalled();
  });

  it('no channel set → no claim, no send', async () => {
    const t = setup();
    loadChannel.mockResolvedValue(null);
    await t.svc.announce(event);
    expect(t.redis.set).not.toHaveBeenCalled();
    expect(t.client.sendEmbed).not.toHaveBeenCalled();
  });
});

describe('eligibleAuthor (each failing field)', () => {
  it.each<[string, Partial<AnnounceLinkRow>]>([
    ['deactivated', { deactivatedAt: new Date() }],
    ['unverified', { verifiedAt: null }],
    ['no twitch id', { twitchUserId: null }],
    ['another twitch id', { twitchUserId: 'tw-other' }],
    ['opted out', { announceOptIn: false }],
  ])('%s → null', (_label, over) => {
    expect(eligibleAuthor({ ...goodRow, ...over }, 'tw-1')).toBeNull();
  });

  it('no row → null; eligible → display name, else username', () => {
    expect(eligibleAuthor(null, 'tw-1')).toBeNull();
    expect(eligibleAuthor(goodRow, 'tw-1')).toBe('alice');
    expect(eligibleAuthor({ ...goodRow, displayName: 'Al' }, 'tw-1')).toBe(
      'Al',
    );
  });
});

describe('StreamAnnounceService post (ROK-2415: one channel)', () => {
  it('channel set → one claim (EX 72000 NX) and one LIVE card with a Watch row', async () => {
    const t = setup();
    await t.svc.announce(event);
    expect(t.redis.set.mock.calls[0]).toEqual([
      announceClaimKey('s-1', 'c-a'),
      '1',
      'EX',
      72000,
      'NX',
    ]);
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(1);
    expect(t.client.sendEmbed.mock.calls[0]?.[0]).toBe('c-a');
    const json = embedOf(t.client.sendEmbed, 0, 1);
    expect(json.author?.name).toBe('▸ LIVE · Twitch');
    expect(json.author?.icon_url).toContain('cdn.discordapp.com/avatars/');
    expect(json.description).toBe('**alice** is streaming **WoW**');
    expect(json.thumbnail?.url).toBe('https://cdn.example/cover.jpg');
    expect(json.footer?.text).toBe('GamerNight · started');
    expect(t.client.sendEmbed.mock.calls[0]?.[2]).toBeDefined();
    expect(loadCover).toHaveBeenCalledWith(expect.anything(), '18122');
  });

  it('remembers the post for 20 h: channel, message id, live', async () => {
    const t = setup();
    await t.svc.announce(event);
    expect(t.post()).toMatchObject({
      channelId: 'c-a',
      messageId: 'm-1',
      endedAt: null,
      input: { streamId: 's-1', startedAt: event.startedAt },
    });
    expect(t.redis.set.mock.calls[1]?.slice(2)).toEqual(['EX', 72000]);
  });

  it('claim already held → no send', async () => {
    const t = setup();
    t.redis.store.set(announceClaimKey('s-1', 'c-a'), '1');
    await t.svc.announce(event);
    expect(t.client.sendEmbed).not.toHaveBeenCalled();
  });

  it('send failure → claim released, nothing remembered, resolves', async () => {
    const t = setup();
    t.client.sendEmbed.mockRejectedValueOnce(
      Object.assign(new Error('gone'), { code: 10003 }),
    );
    await expect(t.svc.announce(event)).resolves.toBeUndefined();
    expect(t.redis.del).toHaveBeenCalledWith(announceClaimKey('s-1', 'c-a'));
    expect(t.redis.del).toHaveBeenCalledTimes(1);
    expect(t.post()).toBeNull();
  });

  it('a failing cover lookup also releases the claim and never throws', async () => {
    const t = setup();
    loadCover.mockRejectedValueOnce(new Error('db down'));
    await expect(t.svc.announce(event)).resolves.toBeUndefined();
    expect(t.client.sendEmbed).not.toHaveBeenCalled();
    expect(t.redis.store.has(announceClaimKey('s-1', 'c-a'))).toBe(false);
  });
});

describe('StreamAnnounceService stream end (ROK-2462)', () => {
  it('went-offline edits the same post to ENDED with no row, kept 30 min', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended(offline);
    expect(t.client.editEmbed).toHaveBeenCalledTimes(1);
    const call = t.client.editEmbed.mock.calls[0] as unknown[];
    expect(call.slice(0, 2)).toEqual(['c-a', 'm-1']);
    expect(call[3]).toBeUndefined();
    const json = embedOf(t.client.editEmbed, 0, 2);
    expect(json.author?.name).toMatch(/^■ ENDED · Twitch · /);
    expect(json.description).toBe('**alice** was streaming **WoW**');
    expect(json.image).toBeUndefined();
    expect(t.post()?.endedAt).toEqual(expect.any(String));
    expect(t.redis.set.mock.calls.at(-1)?.slice(2)).toEqual([
      'EX',
      REOPEN_WINDOW_SECONDS,
    ]);
  });

  it.each<[string, Partial<TwitchWentOfflineEvent>]>([
    ['another stream id', { streamId: 's-other' }],
    ['a player with no post', { userId: 99 }],
  ])('%s → no edit', async (_label, over) => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended({ ...offline, ...over });
    expect(t.client.editEmbed).not.toHaveBeenCalled();
  });

  it('a second went-offline for an ended post → no second edit', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended(offline);
    await t.svc.ended(offline);
    expect(t.client.editEmbed).toHaveBeenCalledTimes(1);
  });

  it('bot offline → no edit, the post stays remembered as live', async () => {
    const t = setup();
    await t.svc.announce(event);
    t.client.isConnected.mockReturnValue(false);
    await t.svc.ended(offline);
    expect(t.client.editEmbed).not.toHaveBeenCalled();
    expect(t.post()?.endedAt).toBeNull();
  });

  it('a failing edit is swallowed and the post is still marked ended', async () => {
    const t = setup();
    await t.svc.announce(event);
    t.client.editEmbed.mockRejectedValueOnce(
      Object.assign(new Error('unknown message'), { code: 10008 }),
    );
    await expect(t.svc.ended(offline)).resolves.toBeUndefined();
    expect(t.post()?.endedAt).toEqual(expect.any(String));
  });
});

const restart: TwitchWentLiveEvent = {
  ...event,
  streamId: 's-2',
  startedAt: '2026-12-05T21:20:00Z',
  title: 'Back again',
};

describe('StreamAnnounceService restart inside the window (ROK-2462)', () => {
  it('a new broadcast inside the window flips the post back to LIVE: no second post', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended(offline);
    await t.svc.announce(restart);
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(1);
    expect(t.client.editEmbed).toHaveBeenCalledTimes(2);
    const call = t.client.editEmbed.mock.calls[1] as unknown[];
    expect(call.slice(0, 2)).toEqual(['c-a', 'm-1']);
    expect(call[3]).toBeDefined();
    const json = embedOf(t.client.editEmbed, 1, 2);
    expect(json.author?.name).toBe('▸ LIVE · Twitch');
    expect(json.title).toBe('Back again');
    expect(json.timestamp).toBe('2026-12-05T18:00:00.000Z');
    expect(json.image?.url).toContain('?v=s-2');
    expect(t.post()).toMatchObject({
      messageId: 'm-1',
      endedAt: null,
      input: { streamId: 's-2', startedAt: event.startedAt },
    });
  });

  it('the re-opened post ends again on the new stream id', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended(offline);
    await t.svc.announce(restart);
    await t.svc.ended({ ...offline, streamId: 's-2' });
    expect(embedOf(t.client.editEmbed, 2, 2).author?.name).toMatch(/^■ ENDED/);
  });
});

describe('StreamAnnounceService restart that posts anew (ROK-2462)', () => {
  it('after the window → a new post, the old one is left alone', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended(offline);
    const old = t.post();
    if (old === null) throw new Error('no post remembered');
    const longAgo = new Date(
      Date.now() - (REOPEN_WINDOW_SECONDS + 60) * 1000,
    ).toISOString();
    t.redis.store.set(
      streamPostKey(7),
      JSON.stringify({ ...old, endedAt: longAgo }),
    );
    t.client.sendEmbed.mockResolvedValueOnce({ id: 'm-2' });
    await t.svc.announce(restart);
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(2);
    expect(t.client.editEmbed).toHaveBeenCalledTimes(1);
    expect(t.post()?.messageId).toBe('m-2');
  });

  it('the channel changed since → a new post in the new channel', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended(offline);
    loadChannel.mockResolvedValue('c-b');
    await t.svc.announce(restart);
    expect(t.client.sendEmbed.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      'c-a',
      'c-b',
    ]);
  });

  it('the old message is gone → the re-open edit fails and a new card posts', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended(offline);
    t.client.editEmbed.mockRejectedValueOnce(
      Object.assign(new Error('unknown message'), { code: 10008 }),
    );
    t.client.sendEmbed.mockResolvedValueOnce({ id: 'm-2' });
    await t.svc.announce(restart);
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(2);
    expect(t.post()?.messageId).toBe('m-2');
  });

  it('an end that was never seen → the stale post is marked ENDED (no duration), then a new card', async () => {
    const t = setup();
    await t.svc.announce(event);
    t.client.sendEmbed.mockResolvedValueOnce({ id: 'm-2' });
    await t.svc.announce(restart);
    expect(embedOf(t.client.editEmbed, 0, 2).author?.name).toBe(
      '■ ENDED · Twitch',
    );
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(2);
    expect(t.post()?.messageId).toBe('m-2');
  });
});

describe('StreamAnnounceService same stream returns (ROK-2462)', () => {
  it('a stream that drops for a tick and returns under the same id flips its card back to LIVE', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended(offline);
    await t.svc.announce({ ...event, title: 'Still going' });
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(1);
    expect(t.client.editEmbed).toHaveBeenCalledTimes(2);
    const json = embedOf(t.client.editEmbed, 1, 2);
    expect(json.author?.name).toBe('▸ LIVE · Twitch');
    expect(json.title).toBe('Still going');
    expect(t.post()).toMatchObject({ messageId: 'm-1', endedAt: null });
  });

  it('the same id again while its card is live → no edit, no post', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.announce(event);
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(1);
    expect(t.client.editEmbed).not.toHaveBeenCalled();
  });

  it('a failing resume edit never throws and never posts', async () => {
    const t = setup();
    await t.svc.announce(event);
    await t.svc.ended(offline);
    t.client.editEmbed.mockRejectedValueOnce(new Error('gone'));
    await expect(t.svc.announce(event)).resolves.toBeUndefined();
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(1);
  });

  it('the post went out but remembering it failed → the claim is kept (no duplicate later)', async () => {
    const t = setup();
    t.redis.set.mockImplementationOnce((key: string, value: string) => {
      t.redis.store.set(key, value);
      return Promise.resolve('OK');
    });
    t.redis.set.mockRejectedValueOnce(new Error('redis down'));
    await expect(t.svc.announce(event)).resolves.toBeUndefined();
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(1);
    expect(t.redis.del).not.toHaveBeenCalled();
    await t.svc.announce(event);
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(1);
  });
});

describe('StreamAnnounceService ordering (ROK-2462)', () => {
  it('offline then live emitted back to back run in order (one tick, new id)', async () => {
    const t = setup();
    await t.svc.announce(event);
    const both = [t.svc.ended(offline), t.svc.announce(restart)];
    await Promise.all(both);
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(1);
    expect(t.client.editEmbed).toHaveBeenCalledTimes(2);
    expect(t.post()).toMatchObject({ messageId: 'm-1', endedAt: null });
  });
});

describe('authorAvatarUrl (ROK-2462)', () => {
  it('custom upload, else an absolute avatar, else the Discord avatar, else null', () => {
    const none = { discordId: null, avatar: null, customAvatarUrl: null };
    expect(
      authorAvatarUrl({ ...none, customAvatarUrl: '/avatars/x.png' }),
    ).toBe('/avatars/x.png');
    expect(
      authorAvatarUrl({ ...none, avatar: 'https://a.example/a.png' }),
    ).toBe('https://a.example/a.png');
    expect(authorAvatarUrl(goodRow)).toBe(
      `https://cdn.discordapp.com/avatars/123456789012345678/${'a'.repeat(32)}.png?size=64`,
    );
    expect(authorAvatarUrl({ ...none, discordId: 'local:alice' })).toBeNull();
    expect(authorAvatarUrl({ ...none, avatar: 'not-a-hash' })).toBeNull();
  });
});

describe('dedupe TTL', () => {
  it('is 72000 s, under a day', () => {
    expect(ANNOUNCE_CLAIM_TTL_SECONDS).toBe(72000);
    expect(ANNOUNCE_CLAIM_TTL_SECONDS).toBeLessThan(86_400);
  });
});
