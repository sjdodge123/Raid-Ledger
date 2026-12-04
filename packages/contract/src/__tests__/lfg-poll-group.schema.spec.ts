/**
 * ROK-2372 L1 — the LFG group a scheduling poll was converted from, on the
 * match detail. Additive + optional: an existing payload without it still parses.
 */
import { describe, expect, it } from 'vitest';
import { LfgPollGroupSchema } from '../lfg-groups.schema.js';
import { MatchDetailResponseSchema } from '../lineup-match.schema.js';

const group = {
  key: 'dungeon:36',
  label: 'The Deadmines',
  kind: 'dungeon',
  rosterShape: { tank: 1, healer: 1, dps: 3 },
  contentInstanceIds: [36],
};

const match = {
  id: 1, lineupId: 2, gameId: 9, status: 'scheduling', thresholdMet: true,
  voteCount: 3, votePercentage: null, fitType: null, linkedEventId: null,
  createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z',
  gameName: 'WoW', gameCoverUrl: null, playerCap: null, members: [],
};

describe('LfgPollGroupSchema', () => {
  it('parses a full group', () => {
    expect(LfgPollGroupSchema.parse(group)).toEqual(group);
  });

  it('parses without a roster shape', () => {
    const { rosterShape: _omit, ...rest } = group;
    expect(LfgPollGroupSchema.parse(rest).rosterShape).toBeUndefined();
  });

  it('rejects a malformed key', () => {
    expect(LfgPollGroupSchema.safeParse({ ...group, key: 'Dungeon 36' }).success).toBe(false);
  });

  it('rejects a non-positive instance id', () => {
    expect(LfgPollGroupSchema.safeParse({ ...group, contentInstanceIds: [0] }).success).toBe(false);
  });
});

describe('MatchDetailResponseSchema.lfgGroup', () => {
  it('parses an existing payload without the field', () => {
    const r = MatchDetailResponseSchema.safeParse(match);
    expect(r.success ? r.data.lfgGroup : 'parse failed').toBeUndefined();
  });

  it('parses null', () => {
    const r = MatchDetailResponseSchema.safeParse({ ...match, lfgGroup: null });
    expect(r.success ? r.data.lfgGroup : 'parse failed').toBeNull();
  });

  it('parses a full group', () => {
    const r = MatchDetailResponseSchema.safeParse({ ...match, lfgGroup: group });
    expect(r.success ? r.data.lfgGroup : 'parse failed').toEqual(group);
  });

  it('rejects a group with a bad key', () => {
    const bad = { ...match, lfgGroup: { ...group, key: 'nope' } };
    expect(MatchDetailResponseSchema.safeParse(bad).success).toBe(false);
  });
});
