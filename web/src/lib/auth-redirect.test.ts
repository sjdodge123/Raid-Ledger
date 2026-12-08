/**
 * ROK-1757 — consumeAuthRedirect only ever returns a same-origin relative
 * path. The stored value is attacker-reachable in principle (any future
 * writer), so a full URL or protocol-relative host must never reach navigate().
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { blockWebStorage } from '../test/block-web-storage';
import { saveAuthRedirect, consumeAuthRedirect, clearAuthRedirect } from './auth-redirect';

describe('consumeAuthRedirect — open-redirect guard (ROK-1757)', () => {
    beforeEach(() => sessionStorage.clear());

    it('returns a same-origin relative path unchanged', () => {
        saveAuthRedirect('/events/1');
        expect(consumeAuthRedirect()).toBe('/events/1');
    });

    it.each(['//evil.com', 'https://evil.com', '/\\evil.com'])(
        'drops %s so the caller falls back to its default',
        (hostile) => {
            saveAuthRedirect(hostile);
            expect(consumeAuthRedirect()).toBeNull();
        },
    );

    it('still clears both keys when the stored value is rejected', () => {
        saveAuthRedirect('https://evil.com');
        consumeAuthRedirect();
        expect(sessionStorage.getItem('authRedirect')).toBeNull();
        expect(sessionStorage.getItem('authRedirectSavedAt')).toBeNull();
    });
});

describe('auth redirect with blocked storage (TECH-DEBT L4009)', () => {
    let restore: () => void = () => {};
    afterEach(() => restore());

    it('save does not throw and consume returns null', () => {
        restore = blockWebStorage();
        expect(() => saveAuthRedirect('/events/1')).not.toThrow();
        expect(consumeAuthRedirect()).toBeNull();
    });
});

describe('clearAuthRedirect (ROK-2430)', () => {
    beforeEach(() => sessionStorage.clear());

    it('forgets a saved destination so a later consume returns nothing', () => {
        saveAuthRedirect('/events/1');
        clearAuthRedirect();
        expect(consumeAuthRedirect(), 'a cleared redirect must not resume').toBeNull();
        expect(sessionStorage.getItem('authRedirect')).toBeNull();
        expect(sessionStorage.getItem('authRedirectSavedAt')).toBeNull();
    });
});
