import {
  buildStreamAnnounceEmbed,
  buildStreamWatchRow,
  neutraliseTimestampMarkup,
  twitchPreviewUrl,
  WATCH_LABEL,
  type StreamAnnounceEmbedInput,
  type StreamAnnounceState,
} from './stream-announce.embed';
import {
  colorForState,
  DEFAULT_COMMUNITY_NAME,
} from '../../../discord-bot/embeds/embed-chrome.helpers';

const base: StreamAnnounceEmbedInput = {
  authorName: 'Alice',
  login: 'streamer_one',
  displayName: 'Streamer_One',
  title: 'Raid night',
  gameName: 'World of Warcraft',
  startedAt: '2026-12-05T18:00:00Z',
  streamId: '4711',
  avatarUrl: 'https://cdn.example/a.png',
  coverUrl: 'https://cdn.example/cover.jpg',
};
const ENDED: StreamAnnounceState = {
  kind: 'ended',
  endedAt: '2026-12-05T21:12:00Z',
};
const build = (
  over: Partial<StreamAnnounceEmbedInput> = {},
  state: StreamAnnounceState = { kind: 'live' },
) =>
  buildStreamAnnounceEmbed({ ...base, ...over }, state, {
    timezone: 'UTC',
  }).toJSON();

describe('buildStreamAnnounceEmbed: the LIVE half (ROK-2462)', () => {
  it('LIVE line with the avatar, one sentence, no Game field', () => {
    const json = build();
    expect(json.author).toEqual({
      name: '▸ LIVE · Twitch',
      icon_url: 'https://cdn.example/a.png',
    });
    expect(json.title).toBe('Raid night');
    expect(json.url).toBe('https://www.twitch.tv/streamer_one');
    expect(json.description).toBe(
      '**Alice** is streaming **World of Warcraft**',
    );
    expect(json.fields).toBeUndefined();
    expect(json.color).toBe(colorForState('live'));
    expect(json.timestamp).toBe('2026-12-05T18:00:00.000Z');
    expect(json.footer?.text).toBe(`${DEFAULT_COMMUNITY_NAME} · started`);
  });

  it('shows the stream preview and the library cover', () => {
    const json = build();
    expect(json.image?.url).toBe(
      'https://static-cdn.jtvnw.net/previews-ttv/live_user_streamer_one-640x360.jpg?v=4711',
    );
    expect(json.thumbnail?.url).toBe('https://cdn.example/cover.jpg');
  });

  it('no category → "is live on Twitch", never "No category"', () => {
    const json = build({ gameName: '  ', coverUrl: null });
    expect(json.description).toBe('**Alice** is live on Twitch');
    expect(JSON.stringify(json)).not.toContain('No category');
    expect(json.thumbnail).toBeUndefined();
  });

  it('no avatar → an author line without an icon', () => {
    expect(build({ avatarUrl: null }).author).toEqual({
      name: '▸ LIVE · Twitch',
    });
  });

  it('uses the community name in the footer when one is set', () => {
    const json = buildStreamAnnounceEmbed(
      base,
      { kind: 'live' },
      { communityName: 'GamerNight' },
    ).toJSON();
    expect(json.footer?.text).toBe('GamerNight · started');
  });

  it('an empty title falls back to "<Twitch name> on Twitch"', () => {
    expect(build({ title: '   ' }).title).toBe('Streamer_One on Twitch');
  });

  it('a login outside ^[a-zA-Z0-9_]{1,25}$ gets no URL and no preview', () => {
    for (const login of ['evil.com/x', 'a'.repeat(26)]) {
      const json = build({ login });
      expect(json.url).toBeUndefined();
      expect(json.image).toBeUndefined();
    }
  });

  it('an invalid startedAt leaves out the timestamp', () => {
    expect(build({ startedAt: 'not-a-date' }).timestamp).toBeUndefined();
  });
});

describe('buildStreamAnnounceEmbed: the ENDED half (ROK-2462)', () => {
  it('ENDED line with the duration, slate, past tense, the time window', () => {
    const json = build({}, ENDED);
    expect(json.author?.name).toBe('■ ENDED · Twitch · 3h 12m');
    expect(json.author?.icon_url).toBe('https://cdn.example/a.png');
    expect(json.color).toBe(colorForState('done'));
    expect(json.description).toBe(
      '**Alice** was streaming **World of Warcraft**',
    );
    expect(json.footer?.text).toBe(`${DEFAULT_COMMUNITY_NAME} · 6:00–9:12 PM`);
    expect(json.timestamp).toBe('2026-12-05T18:00:00.000Z');
  });

  it('keeps the title link and the cover, drops the stream preview', () => {
    const json = build({}, ENDED);
    expect(json.url).toBe('https://www.twitch.tv/streamer_one');
    expect(json.thumbnail?.url).toBe('https://cdn.example/cover.jpg');
    expect(json.image).toBeUndefined();
  });

  it('no category → "was live on Twitch"', () => {
    expect(build({ gameName: '' }, ENDED).description).toBe(
      '**Alice** was live on Twitch',
    );
  });

  it('an unknown end time → no duration and a plain "ended" footer', () => {
    const json = build({}, { kind: 'ended', endedAt: null });
    expect(json.author?.name).toBe('■ ENDED · Twitch');
    expect(json.footer?.text).toBe(`${DEFAULT_COMMUNITY_NAME} · ended`);
  });
});

describe('buildStreamAnnounceEmbed: hostile and oversized input', () => {
  it('a hostile title cannot ping: no content, kept verbatim, cut at 256 (E9)', () => {
    const hostile = `@everyone <@123> **x** ${'y'.repeat(500)}`;
    const json = build({ title: hostile });
    expect(json).not.toHaveProperty('content');
    expect(json.title).toHaveLength(256);
    expect(json.title?.startsWith('@everyone <@123> **x** ')).toBe(true);
    expect(json.title?.endsWith('…')).toBe(true);
  });

  it('escapes markdown and masked links in the game and the member name', () => {
    const description =
      build({
        authorName: '*bold*_x_',
        gameName: '**Raid** [x](https://evil)',
      }).description ?? '';
    expect(description.startsWith('**\\*bold\\*\\_x\\_** is streaming')).toBe(
      true,
    );
    expect(description).toContain('\\*\\*Raid\\*\\*');
    expect(description).not.toMatch(/(^|[^\\])\[x\]\(/);
  });

  it('cuts an oversized name and game before escaping, so the bold closes', () => {
    const description =
      build({ authorName: '_'.repeat(5000), gameName: '*'.repeat(5000) })
        .description ?? '';
    expect(description.length).toBeLessThan(700);
    expect(description.endsWith('…**')).toBe(true);
  });

  it('a name carrying <t: markup is neutralised in the sentence', () => {
    const description = build({
      authorName: 'Eve <t:1700000000:R>',
    }).description;
    expect(description).toContain('Eve <​t:1700000000:R>');
    expect(description).not.toContain('<t:');
  });

  it('never splits an emoji at the title cut', () => {
    const title = `${'x'.repeat(254)}😀tail`;
    expect(build({ title }).title).toBe(`${'x'.repeat(254)}…`);
  });
});

describe('twitchPreviewUrl / buildStreamWatchRow', () => {
  it('lower-cases the login and encodes the stream id', () => {
    expect(twitchPreviewUrl('Streamer_One', 'a b')).toBe(
      'https://static-cdn.jtvnw.net/previews-ttv/live_user_streamer_one-640x360.jpg?v=a%20b',
    );
    expect(twitchPreviewUrl('evil.com/x', '1')).toBeNull();
  });

  it('one link button to the channel; null for a bad login', () => {
    const row = buildStreamWatchRow('streamer_one')?.toJSON();
    expect(row?.components).toEqual([
      expect.objectContaining({
        label: WATCH_LABEL,
        url: 'https://www.twitch.tv/streamer_one',
      }),
    ]);
    expect(WATCH_LABEL).toBe('Watch on Twitch ↗');
    expect(buildStreamWatchRow('evil.com/x')).toBeNull();
  });
});

describe('neutraliseTimestampMarkup', () => {
  it('breaks every <t: token and leaves other text alone', () => {
    expect(neutraliseTimestampMarkup('a <t:1:R> b <t:2:F>')).toBe(
      'a <​t:1:R> b <​t:2:F>',
    );
    expect(neutraliseTimestampMarkup('<b> plain')).toBe('<b> plain');
  });
});
