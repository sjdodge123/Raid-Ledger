/** ROK-2372 — the lock-in roster/title deep-link params. */
import { describe, it, expect } from 'vitest';
import { parseRosterPrefill, parseTitlePrefill } from './create-event-prefill';

const q = (s: string) => new URLSearchParams(s);

describe('parseRosterPrefill (ROK-2372)', () => {
    it('reads the three counts', () => {
        expect(parseRosterPrefill(q('slotTank=1&slotHealer=1&slotDps=3'))).toEqual({ tank: 1, healer: 1, dps: 3 });
    });
    it.each([
        ['absent', ''],
        ['one count missing', 'slotTank=1&slotHealer=1'],
        ['a negative count', 'slotTank=-1&slotHealer=1&slotDps=3'],
        ['a non-number', 'slotTank=x&slotHealer=1&slotDps=3'],
        ['an all-zero roster', 'slotTank=0&slotHealer=0&slotDps=0'],
    ])('is null for %s', (_label, raw) => {
        expect(parseRosterPrefill(q(raw))).toBeNull();
    });
});

describe('parseTitlePrefill (ROK-2372 Q4)', () => {
    it('trims the title', () => {
        expect(parseTitlePrefill(q('title=%20The%20Deadmines%20'))).toBe('The Deadmines');
    });
    it('caps it at the form limit', () => {
        expect(parseTitlePrefill(q(`title=${'a'.repeat(250)}`))).toHaveLength(200);
    });
    it.each([['absent', ''], ['blank', 'title=%20%20']])('is null when %s', (_label, raw) => {
        expect(parseTitlePrefill(q(raw))).toBeNull();
    });
});
