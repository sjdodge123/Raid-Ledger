/**
 * ROK-2458 §1 — the composer's worked examples, formats, sanitising, the 255
 * cap and the output invariants.
 */
import {
  MOTD_EVENTS_DEFAULT_OPENER,
  WOW_GUILD_MOTD_MAX,
  hasIngameControlChars,
} from '@raid-ledger/contract';
import {
  composeGuildMotd,
  motdDayTime,
  motdHost,
  sanitiseMotdPart,
  timeZoneLabel,
  type MotdEventInput,
  type OpenRoles,
} from './guild-motd-compose.helpers';

const NY = 'America/New_York';
const HOST = 'https://raid.gamernight.net/';
const OPENER = MOTD_EVENTS_DEFAULT_OPENER;

/** A wall-clock instant: Dec 2026 New York is UTC-5. */
const est = (day: number, h: number, m = 0) =>
  new Date(Date.UTC(2026, 11, day, h + 5, m));
const ev = (start: Date, title: string, roles: OpenRoles): MotdEventInput => ({
  start,
  title,
  roles,
});
const compose = (events: MotdEventInput[], over: object = {}) =>
  composeGuildMotd({
    opener: OPENER,
    timeZone: NY,
    host: HOST,
    events,
    ...over,
  });

describe('composeGuildMotd — worked examples', () => {
  it('example 1: three events, roles in fixed order, generic = any role', () => {
    const out = compose([
      ev(est(15, 20), 'Molten Core', ['healer', 'tank']),
      ev(est(17, 20), 'Blackwing Lair', ['dps']),
      ev(est(19, 19), 'Karazhan', 'any'),
    ]);
    expect(out).toBe(
      'Raids need you! Open spots this week (times EST): Tue 8pm Molten Core (tank, healer), Thu 8pm Blackwing Lair (dps), Sat 7pm Karazhan (any role). Sign up: raid.gamernight.net',
    );
    expect(out).toHaveLength(173);
  });

  it('example 2: half hours, noon and midnight', () => {
    const out = compose([
      ev(est(15, 20, 30), 'Onyxia', ['healer']),
      ev(est(17, 12), 'ZG', ['tank']),
      ev(est(19, 0), 'Late Night AQ20', 'any'),
    ]);
    expect(out).toBe(
      'Raids need you! Open spots this week (times EST): Tue 8:30pm Onyxia (healer), Thu 12pm ZG (tank), Sat 12am Late Night AQ20 (any role). Sign up: raid.gamernight.net',
    );
    expect(out).toHaveLength(163);
  });

  it('example 3: nothing open → opener + sign-up; opener alone without a host', () => {
    expect(compose([])).toBe('Raids need you! Sign up: raid.gamernight.net');
    expect(compose([], { host: null })).toBe('Raids need you!');
  });

  it('example 4: escape codes, emoji and a tab are cleaned out of a title', () => {
    const out = compose([
      ev(est(15, 20), '|cffff0000MC|r \u{1F525} run\tnight', ['dps']),
    ]);
    expect(out).toContain(
      ': Tue 8pm MC run night (dps). Sign up: raid.gamernight.net',
    );
  });

  it('example 5: a long title is cut to 37 characters plus ...', () => {
    const out = compose([
      ev(
        est(15, 20),
        'Molten Core full clear plus Onyxia and a bonus Ragnaros attempt',
        ['tank'],
      ),
    ]);
    expect(out).toContain(
      'Tue 8pm Molten Core full clear plus Onyxia an... (tank).',
    );
  });

  it('example 6: drops the farthest entries and says +N more', () => {
    const events = [14, 15, 16, 17, 18, 19, 20].map((d, i) =>
      ev(
        est(d, 20),
        `Raid number ${d}`,
        i % 2 === 0 ? ['tank', 'healer', 'dps'] : ['dps'],
      ),
    );
    const out = compose(events);
    expect(out.length).toBeLessThanOrEqual(WOW_GUILD_MOTD_MAX);
    const more = /\+(\d+) more\. Sign up/.exec(out);
    expect(more?.[1]).toBeDefined();
    const dropped = Number(more?.[1]);
    const listed = events.length - dropped;
    // Exactly the soonest `listed` are kept, and one more would not fit.
    expect(out).toContain(`Raid number ${13 + listed} (`);
    expect(out).not.toContain(`Raid number ${14 + listed} (`);
    // One more entry would not fit: listing the next soonest also truncates.
    expect(compose(events.slice(0, listed + 1))).toContain(' +1 more.');
    expect(compose(events.slice(0, listed))).not.toContain('more.');
  });

  it('examples 7 and 8: Berlin wall clock with GMT+1; New York in July is EDT', () => {
    const berlin = compose(
      [ev(new Date('2026-12-15T19:00:00Z'), 'MC', 'any')],
      {
        timeZone: 'Europe/Berlin',
      },
    );
    expect(berlin).toContain('(times GMT+1): Tue 8pm MC');
    const july = compose([ev(new Date('2026-07-14T00:00:00Z'), 'MC', 'any')]);
    expect(july).toContain('(times EDT): Mon 8pm MC');
  });
});

describe('formats', () => {
  it.each([
    ['2026-12-15T01:00:00Z', 'Mon 8pm'],
    ['2026-12-15T01:30:00Z', 'Mon 8:30pm'],
    ['2026-12-15T17:00:00Z', 'Tue 12pm'],
    ['2026-12-15T05:00:00Z', 'Tue 12am'],
  ])('%s in New York is %s', (iso, want) => {
    expect(motdDayTime(new Date(iso), NY)).toBe(want);
  });

  it.each([
    [NY, '2026-12-15T12:00:00Z', 'EST'],
    [NY, '2026-07-15T12:00:00Z', 'EDT'],
    ['Europe/Berlin', '2026-12-15T12:00:00Z', 'GMT+1'],
    ['Asia/Kolkata', '2026-12-15T12:00:00Z', 'GMT+5:30'],
    ['Asia/Kathmandu', '2026-12-15T12:00:00Z', 'GMT+5:45'],
    ['UTC', '2026-12-15T12:00:00Z', 'UTC'],
  ])('%s at %s is labelled %s', (tz, iso, want) => {
    expect(timeZoneLabel(tz, new Date(iso))).toBe(want);
  });

  it('host: scheme and trailing slash stripped; over 60 → null; null stays null', () => {
    expect(motdHost('https://raid.gamernight.net/')).toBe(
      'raid.gamernight.net',
    );
    expect(motdHost('http://localhost:5173')).toBe('localhost:5173');
    expect(motdHost(`https://${'a'.repeat(61)}`)).toBeNull();
    expect(motdHost(null)).toBeNull();
  });

  it('a host over 60 ends the list with a plain full stop', () => {
    const out = compose([ev(est(15, 20), 'MC', 'any')], {
      host: `https://${'a'.repeat(61)}`,
    });
    expect(out.endsWith('Tue 8pm MC (any role).')).toBe(true);
  });
});

describe('sanitiseMotdPart', () => {
  it.each([
    ['|cff00ff00Green|r', 'Green'],
    ['|Hitem:19019|h[Thunderfury]|h', '[Thunderfury]'],
    ['|TInterface\\Icons\\x:0|t Icon', 'Icon'],
    ['a|b', 'ab'],
    ['line\none\r\ntwo', 'line one two'],
    ['\u0085c1\u0007bell', 'c1 bell'],
    ['  spaced   out  ', 'spaced out'],
    ['\u{1F525}\u{1F389}', 'Event'],
    ['', 'Event'],
  ])('%j → %j', (raw, want) => {
    expect(sanitiseMotdPart(raw)).toBe(want);
  });

  it('cuts at 40: first 37 characters, trailing space trimmed, then ...', () => {
    expect(sanitiseMotdPart('x'.repeat(40))).toBe('x'.repeat(40));
    expect(sanitiseMotdPart('y'.repeat(41))).toBe(`${'y'.repeat(37)}...`);
    expect(sanitiseMotdPart(`${'z'.repeat(36)} tail end`)).toBe(
      `${'z'.repeat(36)}...`,
    );
  });
});

describe('output invariants (property loop)', () => {
  const ALPHABET = [
    'a',
    'Z',
    ' ',
    '|',
    '\n',
    '\t',
    '\u0007',
    '\u0090',
    '\u{1F600}',
    'é',
    '|cffffffff',
    '|r',
    '7',
  ];
  let seed = 2458;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const randText = (max: number) =>
    Array.from(
      { length: rand(max) },
      () => ALPHABET[rand(ALPHABET.length)] ?? '',
    ).join('');
  const zones = [
    NY,
    'Europe/Berlin',
    'Asia/Kathmandu',
    'UTC',
    'Pacific/Chatham',
  ];

  it('every composition is ≤ 255 with no |, control, newline or astral character', () => {
    for (let i = 0; i < 300; i++) {
      const events = Array.from({ length: rand(40) }, (_, k) =>
        ev(
          est(14 + (k % 7), rand(24), rand(60)),
          randText(90),
          rand(2) ? 'any' : ['dps'],
        ),
      );
      const out = composeGuildMotd({
        opener: randText(60),
        timeZone: zones[rand(zones.length)] ?? 'UTC',
        host: rand(3) === 0 ? null : `https://${randText(70)}`,
        events,
      });
      expect(out.length).toBeLessThanOrEqual(WOW_GUILD_MOTD_MAX);
      expect(out).not.toContain('|');
      expect(out).not.toContain('\n');
      expect(hasIngameControlChars(out)).toBe(false);
      expect(/[\uD800-\uDFFF]/.test(out)).toBe(false);
    }
  });
});
