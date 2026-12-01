import {
  rosterPingTargets,
  type RosterPingAuthor,
  type RosterPingRow,
} from './roster-ping.recipients';
import { effectiveEnd } from './roster-ping.queries';

const row = (
  status: string,
  userId: number | null,
  discordId: string | null,
): RosterPingRow => ({ status, userId, discordId });

const WEB_AUTHOR: RosterPingAuthor = { userId: 1, discordId: null, name: 'A' };

describe('rosterPingTargets (ROK-2390 R2/R4)', () => {
  it('signed_up (bench included) and tentative are reached; others are not', () => {
    const rows = [
      row('signed_up', 2, '222'),
      row('tentative', 3, '333'),
      row('declined', 4, '444'),
      row('roached_out', 5, '555'),
      row('departed', 6, '666'),
    ];
    expect(rosterPingTargets(rows, WEB_AUTHOR)).toEqual({
      discordIds: ['222', '333'],
      userIds: [2, 3],
      count: 2,
    });
  });

  it('local:/unlinked: ids get no mention but keep the bell', () => {
    const rows = [
      row('signed_up', 2, 'local:2'),
      row('signed_up', 3, 'unlinked:x'),
    ];
    expect(rosterPingTargets(rows, WEB_AUTHOR)).toEqual({
      discordIds: [],
      userIds: [2, 3],
      count: 2,
    });
  });

  it('an anonymous Discord signup gets the mention but no bell', () => {
    expect(
      rosterPingTargets([row('signed_up', null, '777')], WEB_AUTHOR),
    ).toEqual({
      discordIds: ['777'],
      userIds: [],
      count: 1,
    });
  });
});

describe('rosterPingTargets — author and dedupe', () => {
  it('removes a linked author from both lists', () => {
    const author: RosterPingAuthor = { userId: 1, discordId: '111', name: 'A' };
    const rows = [row('signed_up', 1, '111'), row('signed_up', 2, '222')];
    expect(rosterPingTargets(rows, author)).toEqual({
      discordIds: ['222'],
      userIds: [2],
      count: 1,
    });
  });

  it('removes an anonymous Discord author by id', () => {
    const author: RosterPingAuthor = {
      userId: null,
      discordId: '777',
      name: 'A',
    };
    const rows = [row('signed_up', null, '777'), row('tentative', 2, '222')];
    expect(rosterPingTargets(rows, author)).toEqual({
      discordIds: ['222'],
      userIds: [2],
      count: 1,
    });
  });

  it('nobody but the author → count 0', () => {
    expect(
      rosterPingTargets([row('signed_up', 1, '111')], WEB_AUTHOR).count,
    ).toBe(0);
  });

  it('dedupes repeated ids', () => {
    const rows = [row('signed_up', 2, '222'), row('tentative', 2, '222')];
    expect(rosterPingTargets(rows, WEB_AUTHOR)).toEqual({
      discordIds: ['222'],
      userIds: [2],
      count: 1,
    });
  });
});

describe('effectiveEnd', () => {
  const end = new Date('2026-12-01T15:00:00Z');
  it('is the scheduled end without a later extension', () => {
    expect(effectiveEnd(end, null)).toBe(end);
    expect(effectiveEnd(end, new Date('2026-12-01T14:00:00Z'))).toBe(end);
  });
  it('is the extension when it runs later', () => {
    const later = new Date('2026-12-01T16:00:00Z');
    expect(effectiveEnd(end, later)).toBe(later);
  });
});
