/** ROK-2371: the `?linked=` toast branches on `provider=google`; ROK-2448: errors show fixed copy per `code`. */
import { describe, it, expect } from 'vitest';
import { linkResultToast } from './link-result-toast';
import { GENERIC_LINK_ERROR } from '../../lib/link-error-copy';

const at = (q: string) => linkResultToast(new URLSearchParams(q));

describe('linkResultToast', () => {
    it.each([
        ['linked=success', { kind: 'success', text: 'Discord account linked successfully!' }],
        ['linked=success&provider=google', { kind: 'success', text: 'Google account linked successfully!' }],
        ['linked=error', { kind: 'error', text: GENERIC_LINK_ERROR }],
        ['linked=error&provider=google', { kind: 'error', text: GENERIC_LINK_ERROR }],
        ['linked=error&provider=google&code=google_unlink_first',
            { kind: 'error', text: 'Unlink your current Google account first' }],
        ['linked=success&provider=steam', { kind: 'success', text: 'Discord account linked successfully!' }],
        // ROK-2411 (V6): Twitch verification has its own success copy.
        ['linked=success&provider=twitch', { kind: 'success', text: 'Twitch channel verified' }],
        ['linked=error&provider=twitch&code=twitch_taken',
            { kind: 'error', text: 'That Twitch account is already verified by another player.' }],
        ['linked=error&provider=twitch', { kind: 'error', text: GENERIC_LINK_ERROR }],
        // ROK-2448: legacy or crafted `message=` text is never shown.
        ['linked=error&message=%3Cb%3EYour%20account%20is%20locked%2C%20call%20555-0100%3C%2Fb%3E',
            { kind: 'error', text: GENERIC_LINK_ERROR }],
        ['linked=error&provider=google&code=%3Cb%3Ecall%20555%3C%2Fb%3E', { kind: 'error', text: GENERIC_LINK_ERROR }],
    ])('%s', (query, expected) => {
        expect(at(query)).toEqual(expected);
    });

    it('is null without a linked= result', () => {
        expect(at('steam=success')).toBeNull();
        expect(at('linked=maybe&provider=google')).toBeNull();
    });
});
