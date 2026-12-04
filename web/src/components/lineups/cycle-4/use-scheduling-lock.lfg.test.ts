/** ROK-2372 (D6, Q3/Q4) — locking an LFG-born poll opens the form pre-filled with its dungeon, roster and title. */
import { describe, it, expect } from 'vitest';
import type { MatchDetailResponseDto, ScheduleSlotWithVotesDto } from '@raid-ledger/contract';
import { createEventUrl } from './use-scheduling-lock';

const slot = { proposedTime: '2030-01-08T20:00:00.000Z' } as unknown as ScheduleSlotWithVotesDto;
const ids = { matchId: 41, lineupId: 40, hubId: null };
const params = (url: string) => new URLSearchParams(url.split('?')[1] ?? '');
const matchWith = (extra: Partial<MatchDetailResponseDto>) =>
    ({ gameId: 5, followupForEventId: null, ...extra }) as unknown as MatchDetailResponseDto;
type LfgGroup = NonNullable<MatchDetailResponseDto['lfgGroup']>;
const DEADMINES: LfgGroup = { key: 'dungeon:63', label: 'The Deadmines', kind: 'dungeon', contentInstanceIds: [63] };
const MOLTEN_CORE: LfgGroup = { key: 'raid:409', label: 'Molten Core', kind: 'raid', contentInstanceIds: [409] };
const PREFILL_KEYS = ['contentInstanceIds', 'contentKind', 'title', 'slotTank', 'slotHealer', 'slotDps'];

describe('createEventUrl — LFG group pre-fill (ROK-2372)', () => {
    it('adds the instance, its roster shape and its name as the title', () => {
        const p = params(createEventUrl(matchWith({ lfgGroup: { ...DEADMINES, rosterShape: { tank: 1, healer: 1, dps: 3 } } }), ids, slot));
        expect(p.get('contentInstanceIds')).toBe('63');
        expect(p.get('title')).toBe('The Deadmines');
        expect([p.get('slotTank'), p.get('slotHealer'), p.get('slotDps')]).toEqual(['1', '1', '3']);
    });

    it('adds the instance and title but no roster when the group has no shape', () => {
        const p = params(createEventUrl(matchWith({ lfgGroup: { ...DEADMINES } }), ids, slot));
        expect(p.get('contentInstanceIds')).toBe('63');
        expect(p.get('title')).toBe('The Deadmines');
        expect(p.has('slotTank')).toBe(false);
    });

    it('names the catalogue the instance comes from: a raid group sends contentKind=raid', () => {
        const p = params(createEventUrl(matchWith({ lfgGroup: { ...MOLTEN_CORE } }), ids, slot));
        expect(p.get('contentInstanceIds')).toBe('409');
        expect(p.get('contentKind')).toBe('raid');
        expect(params(createEventUrl(matchWith({ lfgGroup: { ...DEADMINES } }), ids, slot)).get('contentKind')).toBe('dungeon');
    });

    it.each([
        ['null', { lfgGroup: null }],
        ['absent', {}],
        ['an empty instance list', { lfgGroup: { ...DEADMINES, contentInstanceIds: [] } }],
    ])('adds nothing for %s', (_label, extra) => {
        const p = params(createEventUrl(matchWith(extra as Partial<MatchDetailResponseDto>), ids, slot));
        expect(PREFILL_KEYS.filter((k) => p.has(k))).toEqual([]);
        expect(p.get('matchId')).toBe('41');
    });
});
