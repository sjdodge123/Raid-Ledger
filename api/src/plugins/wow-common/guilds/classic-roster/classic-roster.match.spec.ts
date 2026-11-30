/**
 * ROK-2266 AC5 / D8 — Classic matcher: id wins (renames), realm + name binds
 * an id-less row, the same name on two realms is two rows, unpaired stored
 * rows are departed; plus the update / insert row builders (D14).
 */
import type { ClassicGuildMember } from './classic-guild.fetch';
import {
  classicMemberKey,
  classicRosterInsertValues,
  classicRosterUpdatePatch,
  matchClassicRoster,
  type ClassicExistingRow,
} from './classic-roster.match';

function row(
  id: number,
  name: string,
  realmSlug: string | null,
  blizzardCharacterId: number | null,
): ClassicExistingRow {
  return {
    id,
    characterName: name,
    realmSlug,
    blizzardCharacterId,
    rankIndex: null,
    rankName: null,
  };
}

function member(
  name: string,
  realmSlug: string,
  blizzardId: number | null,
): ClassicGuildMember {
  return { name, realmSlug, blizzardId, level: 60, classId: 1, rank: 2 };
}

const NOW = new Date('2026-11-28T12:00:00Z');

describe('matchClassicRoster (AC5)', () => {
  it('S5: updates a renamed id, binds an id-less realm+name row, inserts another realm', () => {
    const existing = [row(1, 'Bob', 'a', 1), row(2, 'Ann', 'b', null)];
    const bobby = member('Bobby', 'a', 1);
    const annB = member('Ann', 'b', 9);
    const annC = member('Ann', 'c', 7);
    expect(matchClassicRoster(existing, [bobby, annB, annC])).toEqual({
      matched: [
        { existingId: 1, member: bobby },
        { existingId: 2, member: annB },
      ],
      unmatched: [annC],
      departedIds: [],
    });
  });

  it('treats the same name on two realms as two characters', () => {
    const existing = [row(1, 'Ann', 'a', null)];
    const annA = member('Ann', 'a', null);
    const annB = member('Ann', 'b', null);
    const out = matchClassicRoster(existing, [annB, annA]);
    expect(out.matched).toEqual([{ existingId: 1, member: annA }]);
    expect(out.unmatched).toEqual([annB]);
  });

  it('reports a stored row with no member as departed', () => {
    const existing = [row(1, 'Bob', 'a', 1), row(2, 'Gone', 'a', 2)];
    const out = matchClassicRoster(existing, [member('Bob', 'a', 1)]);
    expect(out.departedIds).toEqual([2]);
  });

  it('does not bind by name to a row holding a different Blizzard id', () => {
    const existing = [row(1, 'Ann', 'a', 50)];
    const reborn = member('Ann', 'a', 51);
    expect(matchClassicRoster(existing, [reborn])).toEqual({
      matched: [],
      unmatched: [reborn],
      departedIds: [1],
    });
  });
});

describe('matchClassicRoster — edge cases (D8)', () => {
  it('lets an id match claim its row even when a name match comes first', () => {
    const existing = [row(1, 'Ann', 'a', 5)];
    const impostor = member('Ann', 'a', null);
    const renamed = member('Annie', 'a', 5);
    const out = matchClassicRoster(existing, [impostor, renamed]);
    expect(out.matched).toEqual([{ existingId: 1, member: renamed }]);
    expect(out.unmatched).toEqual([impostor]);
  });

  it('matches names case-insensitively and never pairs a realmless row by name', () => {
    const existing = [row(1, 'ANN', 'a', null), row(2, 'Bo', null, null)];
    const ann = member('ann', 'A', null);
    const bo = member('Bo', 'a', null);
    const out = matchClassicRoster(existing, [ann, bo]);
    expect(out.matched).toEqual([{ existingId: 1, member: ann }]);
    expect(out.unmatched).toEqual([bo]);
    expect(out.departedIds).toEqual([2]);
  });

  it('pairs each stored row at most once', () => {
    const existing = [row(1, 'Ann', 'a', null)];
    const first = member('Ann', 'a', 3);
    const second = member('Ann', 'a', 4);
    const out = matchClassicRoster(existing, [first, second]);
    expect(out.matched).toEqual([{ existingId: 1, member: first }]);
    expect(out.unmatched).toEqual([second]);
  });

  it('keys by realm and NFC-normalised lower-case name', () => {
    expect(classicMemberKey('A', 'Ánn')).toBe(
      classicMemberKey('a', 'Ánn'.toLowerCase()),
    );
    expect(classicMemberKey('a', 'Ann')).not.toBe(classicMemberKey('b', 'Ann'));
  });
});

describe('classicRosterUpdatePatch', () => {
  it('follows the API name, realm, level, class, rank and id', () => {
    const patch = classicRosterUpdatePatch(
      { rankIndex: 2, rankName: 'Officer' },
      member('Bobby', 'b', 1),
      NOW,
    );
    expect(patch).toEqual({
      characterName: 'Bobby',
      realmSlug: 'b',
      level: 60,
      class: 'Warrior',
      rankIndex: 2,
      rankName: 'Officer',
      blizzardCharacterId: 1,
      lastSeenAt: NOW,
      blizzardSeenAt: NOW,
      updatedAt: NOW,
    });
  });

  it('drops the rank name on a rank change and leaves class/id alone when absent', () => {
    const m = { ...member('Bob', 'a', null), classId: null, rank: 5 };
    const patch = classicRosterUpdatePatch(
      { rankIndex: 2, rankName: 'Officer' },
      m,
      NOW,
    );
    expect(patch.rankName).toBeNull();
    expect('class' in patch).toBe(false);
    expect('blizzardCharacterId' in patch).toBe(false);
  });
});

describe('classicRosterInsertValues (D14)', () => {
  it('writes a Blizzard-sourced row with realm, no GUID and no rank name', () => {
    expect(classicRosterInsertValues(42, member('Ann', 'c', 7), NOW)).toEqual({
      guildId: 42,
      guid: null,
      blizzardCharacterId: 7,
      realmSlug: 'c',
      characterName: 'Ann',
      level: 60,
      class: 'Warrior',
      rankIndex: 2,
      rankName: null,
      source: 'blizzard',
      lastSeenAt: NOW,
      blizzardSeenAt: NOW,
      capturedByUserId: null,
      updatedAt: NOW,
    });
  });
});
