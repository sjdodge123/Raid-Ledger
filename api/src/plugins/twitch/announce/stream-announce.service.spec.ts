import { EmbedBuilder } from 'discord.js';
import type Redis from 'ioredis';
import type { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type { TwitchWentLiveEvent } from '../live/twitch-live.types';
import {
  ANNOUNCE_CLAIM_TTL_SECONDS,
  announceClaimKey,
} from './stream-announce.dedupe';
import {
  eligibleAuthor,
  loadAnnounceEligibility,
  streamAnnounceChannels,
  type AnnounceDb,
  type AnnounceLinkRow,
} from './stream-announce.queries';
import { StreamAnnounceService } from './stream-announce.service';

jest.mock('./stream-announce.queries', () => ({
  ...jest.requireActual<object>('./stream-announce.queries'),
  loadAnnounceEligibility: jest.fn(),
  streamAnnounceChannels: jest.fn(),
}));
const loadRow = jest.mocked(loadAnnounceEligibility);
const loadChannels = jest.mocked(streamAnnounceChannels);

const event: TwitchWentLiveEvent = {
  userId: 7,
  twitchUserId: 'tw-1',
  login: 'streamer_one',
  displayName: 'Streamer_One',
  streamId: 's-1',
  startedAt: '2026-12-05T18:00:00Z',
  title: 'Raid night',
  gameName: 'WoW',
  verified: true,
};
const goodRow: AnnounceLinkRow = {
  username: 'alice',
  displayName: null,
  deactivatedAt: null,
  verifiedAt: new Date('2026-12-01T00:00:00Z'),
  twitchUserId: 'tw-1',
  announceOptIn: true,
};

function setup() {
  const isActive = jest.fn().mockReturnValue(true);
  const client = {
    isConnected: jest.fn().mockReturnValue(true),
    getGuildId: jest.fn().mockReturnValue('g-1'),
    sendEmbed: jest.fn().mockResolvedValue({ id: 'm' }),
  };
  const redis = {
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
  };
  const svc = new StreamAnnounceService(
    { isActive } as unknown as PluginRegistryService,
    client as unknown as DiscordBotClientService,
    {} as AnnounceDb,
    redis as unknown as Redis,
  );
  return { svc, isActive, client, redis };
}

beforeEach(() => {
  jest.clearAllMocks();
  loadRow.mockResolvedValue(goodRow);
  loadChannels.mockResolvedValue(['c-a', 'c-b']);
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
    expect(loadChannels).not.toHaveBeenCalled();
    expect(t.redis.set).not.toHaveBeenCalled();
    expect(t.client.sendEmbed).not.toHaveBeenCalled();
  });

  it('no bound channel → no claim, no send', async () => {
    const t = setup();
    loadChannels.mockResolvedValue([]);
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

describe('StreamAnnounceService fan-out', () => {
  it('two channels → two claims (EX 72000 NX) and two sends', async () => {
    const t = setup();
    await t.svc.announce(event);
    expect(t.redis.set.mock.calls).toEqual([
      [announceClaimKey('s-1', 'c-a'), '1', 'EX', 72000, 'NX'],
      [announceClaimKey('s-1', 'c-b'), '1', 'EX', 72000, 'NX'],
    ]);
    expect(t.client.sendEmbed.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      'c-a',
      'c-b',
    ]);
    const embed: unknown = t.client.sendEmbed.mock.calls[0]?.[1];
    if (!(embed instanceof EmbedBuilder)) throw new Error('no embed sent');
    expect(embed.toJSON().author?.name).toBe('alice');
  });

  it('claim already held for A → only B is sent', async () => {
    const t = setup();
    t.redis.set.mockResolvedValueOnce(null).mockResolvedValueOnce('OK');
    await t.svc.announce(event);
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(1);
    expect(t.client.sendEmbed.mock.calls[0]?.[0]).toBe('c-b');
  });

  it('send failure on A → A released, B still sent, resolves', async () => {
    const t = setup();
    t.client.sendEmbed
      .mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 10003 }))
      .mockResolvedValueOnce({ id: 'm' });
    await expect(t.svc.announce(event)).resolves.toBeUndefined();
    expect(t.redis.del).toHaveBeenCalledWith(announceClaimKey('s-1', 'c-a'));
    expect(t.redis.del).toHaveBeenCalledTimes(1);
    expect(t.client.sendEmbed).toHaveBeenCalledTimes(2);
  });
});

describe('dedupe TTL', () => {
  it('is 72000 s, under a day', () => {
    expect(ANNOUNCE_CLAIM_TTL_SECONDS).toBe(72000);
    expect(ANNOUNCE_CLAIM_TTL_SECONDS).toBeLessThan(86_400);
  });
});
