/**
 * ROK-2410 — streaming links: `normalizeStreamHandle` table (valid/invalid per
 * platform, URL forms, case folding, `javascript:`, foreign host, length
 * bounds) plus the DTO schemas.
 * Runs under the contract workspace's vitest (`npm test -w @raid-ledger/contract`).
 */
import { describe, it, expect } from 'vitest';
import {
  STREAM_PLATFORMS,
  TWITCH_PLUGIN_ID,
  buildStreamLinkUrl,
  normalizeStreamHandle,
  StreamLinkSchema,
  TwitchLiveEntrySchema,
  TwitchLiveResponseSchema,
  UpsertStreamLinkSchema,
  type StreamPlatform,
} from '../stream-links.schema.js';

const CHANNEL_ID = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';

describe('constants (ROK-2410)', () => {
  it('lists the three platforms in display order and names the plugin', () => {
    expect(STREAM_PLATFORMS).toEqual(['twitch', 'youtube', 'kick']);
    expect(TWITCH_PLUGIN_ID).toBe('twitch');
  });
});

describe('normalizeStreamHandle — accepted inputs (ROK-2410)', () => {
  it.each<[StreamPlatform, string, string]>([
    ['twitch', 'ninja', 'ninja'],
    ['twitch', 'Ninja', 'ninja'],
    ['twitch', '@Ninja', 'ninja'],
    ['twitch', '  ninja  ', 'ninja'],
    ['twitch', 'abcd', 'abcd'],
    ['twitch', 'a'.repeat(25), 'a'.repeat(25)],
    ['twitch', 'https://twitch.tv/Ninja', 'ninja'],
    ['twitch', 'https://www.twitch.tv/ninja', 'ninja'],
    ['twitch', 'https://m.twitch.tv/ninja', 'ninja'],
    ['twitch', 'https://WWW.Twitch.TV/Ninja/videos', 'ninja'],
    ['twitch', 'https://www.twitch.tv/ninja?ref=x#y', 'ninja'],
    ['kick', 'trainwreck_tv', 'trainwreck_tv'],
    ['kick', 'TrainWreck_TV', 'trainwreck_tv'],
    ['kick', '@trainwreck_tv', 'trainwreck_tv'],
    ['kick', 'https://kick.com/Trainwreck_TV', 'trainwreck_tv'],
    ['kick', 'https://www.kick.com/trainwreck_tv', 'trainwreck_tv'],
    ['youtube', '@SomeChannel', '@SomeChannel'],
    ['youtube', 'SomeChannel', '@SomeChannel'],
    ['youtube', 'some.channel-1_x', '@some.channel-1_x'],
    ['youtube', 'abc', '@abc'],
    ['youtube', CHANNEL_ID, CHANNEL_ID],
    ['youtube', 'https://www.youtube.com/@SomeChannel', '@SomeChannel'],
    ['youtube', 'https://youtube.com/@SomeChannel/videos', '@SomeChannel'],
    ['youtube', 'https://m.youtube.com/@SomeChannel', '@SomeChannel'],
    ['youtube', `https://www.youtube.com/channel/${CHANNEL_ID}`, CHANNEL_ID],
  ])('%s %j → %j', (platform, input, handle) => {
    expect(normalizeStreamHandle(platform, input)).toEqual({ ok: true, handle });
  });
});

describe('normalizeStreamHandle — rejected inputs (ROK-2410)', () => {
  it.each<[StreamPlatform, string]>([
    ['twitch', ''],
    ['twitch', '   '],
    ['twitch', 'abc'],
    ['twitch', 'a'.repeat(26)],
    ['twitch', 'bad name'],
    ['twitch', 'nin-ja'],
    ['twitch', 'javascript:alert(1)'],
    ['twitch', 'https://evil.example/ninja'],
    ['twitch', 'https://twitch.tv.evil.example/ninja'],
    ['twitch', 'https://twitch.tv/'],
    ['twitch', 'http://twitch.tv/ninja'],
    ['twitch', 'https://user:pw@twitch.tv/ninja'],
    ['twitch', 'https://twitch.tv:8443/ninja'],
    ['twitch', 'https://kick.com/ninja'],
    ['twitch', 'twitch.tv/ninja'],
    ['twitch', `https://twitch.tv/${'a'.repeat(200)}`],
    ['kick', 'bad name'],
    ['kick', 'abc'],
    ['kick', 'https://twitch.tv/ninja'],
    ['kick', 'data:text/html,hi'],
    ['youtube', 'ab'],
    ['youtube', '@' + 'a'.repeat(31)],
    ['youtube', 'bad name'],
    ['youtube', 'https://www.youtube.com/'],
    ['youtube', 'https://www.youtube.com/watch?v=abc'],
    ['youtube', 'https://www.youtube.com/channel/notAnId'],
    ['youtube', 'https://evil.example/@SomeChannel'],
    ['youtube', 'javascript:alert(1)'],
  ])('%s %j is rejected with a platform-named message', (platform, input) => {
    const result = normalizeStreamHandle(platform, input);
    expect(result.ok).toBe(false);
    const label = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick' }[platform];
    expect(result).toEqual({
      ok: false,
      message: `Enter a ${label} channel name, like ninja`,
    });
  });

  it.each(['c', 'user'])('a legacy YouTube /%s/ URL asks for the @handle', (kind) => {
    expect(
      normalizeStreamHandle('youtube', `https://www.youtube.com/${kind}/Name`),
    ).toEqual({ ok: false, message: 'Use your @handle or channel link' });
  });
});

describe('buildStreamLinkUrl (ROK-2410)', () => {
  it.each<[StreamPlatform, string, string]>([
    ['twitch', 'ninja', 'https://www.twitch.tv/ninja'],
    ['youtube', '@SomeChannel', 'https://www.youtube.com/@SomeChannel'],
    ['youtube', CHANNEL_ID, `https://www.youtube.com/channel/${CHANNEL_ID}`],
    ['kick', 'trainwreck_tv', 'https://kick.com/trainwreck_tv'],
  ])('%s %j → %s', (platform, handle, url) => {
    expect(buildStreamLinkUrl(platform, handle)).toBe(url);
  });

  it.each<[StreamPlatform, string, string]>([
    ['twitch', 'a/b?c#d', 'https://www.twitch.tv/a%2Fb%3Fc%23d'],
    ['kick', '../x', 'https://kick.com/..%2Fx'],
    ['youtube', '@a/b', 'https://www.youtube.com/@a%2Fb'],
    ['youtube', 'UC#x', 'https://www.youtube.com/channel/UC%23x'],
  ])('%s %j is encoded as one path segment → %s', (platform, handle, url) => {
    expect(buildStreamLinkUrl(platform, handle)).toBe(url);
  });
});

describe('response url fields are https-only (ROK-2410)', () => {
  const link = {
    platform: 'twitch',
    handle: 'ninja',
    verified: false,
    verifiedAt: null,
    announceOptIn: false,
  };
  it.each(['javascript:alert(1)', 'http://www.twitch.tv/ninja', 'ftp://x.test/a'])(
    'rejects %j in StreamLinkSchema and TwitchLiveEntrySchema',
    (url) => {
      expect(StreamLinkSchema.safeParse({ ...link, url }).success).toBe(false);
      expect(TwitchLiveEntrySchema.safeParse({ userId: 1, url }).success).toBe(false);
    },
  );
  it('accepts an https url in both', () => {
    const url = 'https://www.twitch.tv/ninja';
    expect(StreamLinkSchema.safeParse({ ...link, url }).success).toBe(true);
    expect(TwitchLiveEntrySchema.safeParse({ userId: 1, url }).success).toBe(true);
  });
});

describe('DTO schemas (ROK-2410)', () => {
  it('UpsertStreamLinkSchema trims, bounds length and rejects extra keys', () => {
    expect(UpsertStreamLinkSchema.parse({ handle: ' ninja ' })).toEqual({ handle: 'ninja' });
    expect(UpsertStreamLinkSchema.safeParse({ handle: '  ' }).success).toBe(false);
    expect(UpsertStreamLinkSchema.safeParse({ handle: 'a'.repeat(201) }).success).toBe(false);
    expect(UpsertStreamLinkSchema.safeParse({ handle: 'a', extra: 1 }).success).toBe(false);
  });

  it('StreamLinkSchema accepts a read DTO with null verifiedAt', () => {
    const dto = {
      platform: 'twitch',
      handle: 'ninja',
      url: 'https://www.twitch.tv/ninja',
      verified: false,
      verifiedAt: null,
      announceOptIn: false,
    };
    expect(StreamLinkSchema.parse(dto)).toEqual(dto);
    expect(StreamLinkSchema.safeParse({ ...dto, platform: 'tiktok' }).success).toBe(false);
  });

  it('TwitchLiveResponseSchema requires positive integer user ids', () => {
    const ok = { enabled: true, data: [{ userId: 3, url: 'https://www.twitch.tv/ninja' }] };
    expect(TwitchLiveResponseSchema.parse(ok)).toEqual(ok);
    const bad = { enabled: true, data: [{ userId: 0, url: 'https://www.twitch.tv/ninja' }] };
    expect(TwitchLiveResponseSchema.safeParse(bad).success).toBe(false);
  });
});
