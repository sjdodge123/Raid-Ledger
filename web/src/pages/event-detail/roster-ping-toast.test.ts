import { describe, it, expect, vi, beforeEach } from 'vitest';

const success = vi.fn();
const info = vi.fn();
vi.mock('../../lib/toast', () => ({ toast: { success: (m: string) => success(m), info: (m: string) => info(m) } }));

import { rosterPingCopy, toastForRosterPing } from './roster-ping-toast';

describe('roster ping toast (ROK-2390)', () => {
    beforeEach(() => { success.mockClear(); info.mockClear(); });

    it('pluralises the sent copy', () => {
        expect(rosterPingCopy({ status: 'sent', pinged: 1 })).toBe('Pinged 1 player');
        expect(rosterPingCopy({ status: 'sent', pinged: 5 })).toBe('Pinged 5 players');
    });

    it('rounds the cooldown retry up to whole minutes', () => {
        expect(rosterPingCopy({ status: 'cooldown', retryInSec: 1 })).toBe('The roster was pinged recently. Try again in 1 min.');
        expect(rosterPingCopy({ status: 'cooldown', retryInSec: 541 })).toBe('The roster was pinged recently. Try again in 10 min.');
    });

    it('says nobody is signed up, and is silent for not_signed_up / no outcome', () => {
        expect(rosterPingCopy({ status: 'nobody' })).toBe('Nobody else is signed up yet.');
        expect(rosterPingCopy({ status: 'not_signed_up' })).toBeNull();
        expect(rosterPingCopy(undefined)).toBeNull();
    });

    it('toasts success for sent, info for cooldown/nobody, nothing otherwise', () => {
        toastForRosterPing({ status: 'sent', pinged: 2 });
        expect(success).toHaveBeenCalledWith('Pinged 2 players');
        toastForRosterPing({ status: 'nobody' });
        expect(info).toHaveBeenCalledWith('Nobody else is signed up yet.');
        toastForRosterPing({ status: 'not_signed_up' });
        toastForRosterPing(undefined);
        expect(success).toHaveBeenCalledTimes(1);
        expect(info).toHaveBeenCalledTimes(1);
    });
});
