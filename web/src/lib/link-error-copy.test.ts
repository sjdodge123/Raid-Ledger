/** ROK-2448: a link-error landing shows fixed copy, never query text. */
import { describe, it, expect } from 'vitest';
import { TWITCH_LINK_TAKEN_MESSAGE } from '@raid-ledger/contract';
import { GENERIC_LINK_ERROR, linkErrorCopy } from './link-error-copy';

const HOSTILE = '<b>Your account is locked, call 555-0100</b>';

describe('linkErrorCopy', () => {
    it.each([
        ['link_expired', 'Link request expired. Please try again.'],
        ['discord_taken', 'This Discord account is already linked to another user'],
        ['google_unlink_first', 'Unlink your current Google account first'],
        ['steam_taken', 'This Steam account is already linked to another user'],
        ['twitch_taken', TWITCH_LINK_TAKEN_MESSAGE],
    ])('maps the known code %s to its fixed copy', (code, copy) => {
        expect(linkErrorCopy(code)).toBe(copy);
    });

    it.each([
        ['a missing code', null],
        ['an unknown code', 'no_such_code'],
        ['an inherited object key', 'constructor'],
        ['hostile text', HOSTILE],
    ])('shows the generic message for %s', (_label, code) => {
        expect(linkErrorCopy(code)).toBe(GENERIC_LINK_ERROR);
    });

    it('never echoes the hostile text', () => {
        expect(linkErrorCopy(HOSTILE)).not.toContain('555');
    });
});
