import {
  buildStreamAnnounceEmbed,
  neutraliseTimestampMarkup,
  type StreamAnnounceEmbedInput,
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
};
const build = (over: Partial<StreamAnnounceEmbedInput> = {}) =>
  buildStreamAnnounceEmbed({ ...base, ...over }).toJSON();

describe('buildStreamAnnounceEmbed', () => {
  it('names the RL author, links the login, shows the game, sends no content', () => {
    const json = build();
    expect(json.author?.name).toBe('Alice');
    expect(json.title).toBe('Raid night');
    expect(json.url).toBe('https://www.twitch.tv/streamer_one');
    expect(json.fields).toEqual([{ name: 'Game', value: 'World of Warcraft' }]);
    expect(json.color).toBe(colorForState('live'));
    expect(json.timestamp).toBe('2026-12-05T18:00:00.000Z');
  });

  it('truncates a 500-char title to 256 ending in …', () => {
    const json = build({ title: 'x'.repeat(500) });
    expect(json.title).toHaveLength(256);
    expect(json.title?.endsWith('…')).toBe(true);
  });

  it('an empty title falls back to "<name> is live on Twitch"', () => {
    expect(build({ title: '   ' }).title).toBe(
      'Streamer_One is live on Twitch',
    );
  });

  it('an empty game shows "No category"', () => {
    expect(build({ gameName: '' }).fields).toEqual([
      { name: 'Game', value: 'No category' },
    ]);
  });

  it('a login outside ^[a-zA-Z0-9_]{1,25}$ gets no URL', () => {
    expect(build({ login: 'evil.com/x' }).url).toBeUndefined();
    expect(build({ login: 'a'.repeat(26) }).url).toBeUndefined();
  });

  it('an invalid startedAt leaves out the timestamp', () => {
    expect(build({ startedAt: 'not-a-date' }).timestamp).toBeUndefined();
  });

  it('escapes markdown in the description name', () => {
    expect(build({ displayName: '*bold*_x_' }).description).toBe(
      '**\\*bold\\*\\_x\\_** is live on Twitch',
    );
  });
});

describe('buildStreamAnnounceEmbed: hostile and oversized input', () => {
  it('a hostile title cannot ping: no content, kept verbatim, cut at 256 (E9)', () => {
    const hostile = `@everyone <@123> **x** ${'y'.repeat(500)}`;
    const json = build({
      title: hostile,
      gameName: '**Raid** [x](https://evil)',
    });
    expect(json).not.toHaveProperty('content');
    expect(json.title).toHaveLength(256);
    expect(json.title?.startsWith('@everyone <@123> **x** ')).toBe(true);
    expect(json.title?.endsWith('…')).toBe(true);
    const game = json.fields?.[0]?.value ?? '';
    expect(game).toContain('\\*\\*Raid\\*\\*');
    expect(game).not.toMatch(/(^|[^\\])\*\*Raid/);
    expect(game).toContain('\\[x]');
    expect(game).not.toMatch(/(^|[^\\])\[x\]\(/);
  });

  it('escapes markdown in the game before truncating to 1024', () => {
    const value = build({ gameName: '**x** '.repeat(300) }).fields?.[0]?.value;
    expect(value).toHaveLength(1024);
    expect(value?.startsWith('\\*\\*x\\*\\*')).toBe(true);
  });

  it('never splits an emoji at the cut', () => {
    const title = `${'x'.repeat(254)}😀tail`;
    expect(build({ title }).title).toBe(`${'x'.repeat(254)}…`);
  });

  it('caps the description at 4096', () => {
    const description = build({ displayName: '_'.repeat(5000) }).description;
    expect(description).toHaveLength(4096);
  });
});

describe('buildStreamAnnounceEmbed: shared chrome', () => {
  it('takes its chrome from the shared helper: author, footer, stream-start time', () => {
    const json = build({ authorName: 'Bob the Bard' });
    expect(json.author?.name).toBe('Bob the Bard');
    expect(json.footer?.text).toBe(DEFAULT_COMMUNITY_NAME);
    expect(json.timestamp).toBe('2026-12-05T18:00:00.000Z');
  });

  it('does not stamp "now" when the stream start is unknown', () => {
    const json = build({ startedAt: '' });
    expect(json.timestamp).toBeUndefined();
    expect(json.footer?.text).toBe(DEFAULT_COMMUNITY_NAME);
  });

  it('a display name carrying <t: markup still builds, neutralised', () => {
    const json = build({ authorName: 'Eve <t:1700000000:R>' });
    expect(json.author?.name).toBe('Eve <\u200Bt:1700000000:R>');
    expect(json.author?.name).not.toContain('<t:');
  });
});

describe('neutraliseTimestampMarkup', () => {
  it('breaks every <t: token and leaves other text alone', () => {
    expect(neutraliseTimestampMarkup('a <t:1:R> b <t:2:F>')).toBe(
      'a <\u200Bt:1:R> b <\u200Bt:2:F>',
    );
    expect(neutraliseTimestampMarkup('<b> plain')).toBe('<b> plain');
  });
});
