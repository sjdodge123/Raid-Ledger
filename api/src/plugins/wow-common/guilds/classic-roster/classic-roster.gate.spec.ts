/**
 * ROK-2266 AC4 — the Classic roster gate admits only realmed `wow_guild` hubs
 * on `classic1x` / `classicann`; Forever, MoP, retail and realmless rows fail.
 */
import {
  CLASSIC_ROSTER_PREFIXES,
  isClassicRosterHub,
  isClassicRosterPrefix,
  type ClassicRosterGateRow,
} from './classic-roster.gate';

const CLASSIC_HUB: ClassicRosterGateRow = {
  kind: 'wow_guild',
  realmSlug: 'whitemane',
  guildSlug: 'guild01',
};

describe('isClassicRosterHub', () => {
  it.each([
    ['Era/SoD/HC', 'classic1x'],
    ['TBC Anniversary', 'classicann'],
  ])('admits a realmed %s guild hub', (_label, prefix) => {
    expect(isClassicRosterHub(CLASSIC_HUB, prefix)).toBe(true);
  });

  it.each<[string, ClassicRosterGateRow, string | null]>([
    [
      'WoW: Forever (realmless, forever alias)',
      { ...CLASSIC_HUB, realmSlug: null },
      'wow_forever',
    ],
    ['WoW: Forever prefix even with a realm', CLASSIC_HUB, 'wow_forever'],
    ['MoP Classic (held)', CLASSIC_HUB, 'classic'],
    ['retail (null prefix)', CLASSIC_HUB, null],
    [
      'a realmless Classic row',
      { ...CLASSIC_HUB, realmSlug: null },
      'classic1x',
    ],
    ['a blank realm slug', { ...CLASSIC_HUB, realmSlug: '  ' }, 'classic1x'],
    ['no guild slug', { ...CLASSIC_HUB, guildSlug: null }, 'classicann'],
    ['an empty guild slug', { ...CLASSIC_HUB, guildSlug: '' }, 'classicann'],
    [
      'a non-guild hub kind',
      { ...CLASSIC_HUB, kind: 'game_community' },
      'classic1x',
    ],
  ])('rejects %s', (_label, row, prefix) => {
    expect(isClassicRosterHub(row, prefix)).toBe(false);
  });
});

describe('isClassicRosterPrefix', () => {
  it('lists exactly the two Classic roster flavours', () => {
    expect([...CLASSIC_ROSTER_PREFIXES]).toEqual(['classic1x', 'classicann']);
  });

  it.each([null, undefined, '', 'classic', 'CLASSIC1X', 'wow_forever'])(
    'rejects %p',
    (prefix) => {
      expect(isClassicRosterPrefix(prefix)).toBe(false);
    },
  );
});
