import { describe, it, expect, vi } from 'vitest';
import { discordAvatarFields, discordAvatarFor, resolveAvatar, toAvatarUser } from './avatar';

vi.mock('./config', () => ({ API_BASE_URL: '/api' }));

const PROXY = '/discord-avatars/u/7/3?size=64&sig=abc';

describe('toAvatarUser — signed avatar (ROK-2420 S2)', () => {
    it('prefers discordAvatarUrl over the hash-to-CDN build', () => {
        const user = toAvatarUser({ avatar: 'hash1', discordId: '123', discordAvatarUrl: PROXY });
        expect(user.avatar).toBe(`/api${PROXY}`);
        expect(user.discordAvatarUrl).toBe(PROXY);
    });

    it('keeps the legacy CDN build when no signed URL is sent', () => {
        expect(toAvatarUser({ avatar: 'hash1', discordId: '123' }).avatar)
            .toBe('https://cdn.discordapp.com/avatars/123/hash1.png');
    });

    it('resolves a payload with no discordId at all (skew: S5 drops it)', () => {
        expect(resolveAvatar(toAvatarUser({ avatar: null, discordAvatarUrl: PROXY })))
            .toEqual({ url: `/api${PROXY}`, type: 'discord' });
    });

    it('falls back to initials when neither field yields a URL', () => {
        expect(resolveAvatar(toAvatarUser({ avatar: null, discordAvatarUrl: null }))).toEqual({ url: null, type: 'initials' });
    });
});

describe('resolveAvatar — API-relative normalisation (ROK-2420 S2)', () => {
    it('prefixes a proxy path held in avatar', () => {
        expect(resolveAvatar({ avatar: PROXY }).url).toBe(`/api${PROXY}`);
    });

    it('honours a discord preference with only a signed URL', () => {
        const r = resolveAvatar({ avatar: null, discordAvatarUrl: PROXY, avatarPreference: { type: 'discord' } });
        expect(r).toEqual({ url: `/api${PROXY}`, type: 'discord' });
    });

    it('still ranks a custom upload above the signed Discord avatar', () => {
        const r = resolveAvatar({ avatar: null, discordAvatarUrl: PROXY, customAvatarUrl: '/avatars/c.png' });
        expect(r).toEqual({ url: '/api/avatars/c.png', type: 'custom' });
    });
});

describe('discordAvatarFor / discordAvatarFields', () => {
    it('discordAvatarFor prefers the signed URL', () => {
        expect(discordAvatarFor({ avatar: 'h', discordId: '1', discordAvatarUrl: PROXY })).toBe(`/api${PROXY}`);
    });

    it('discordAvatarFields copies both fields and nothing else', () => {
        expect(discordAvatarFields({ discordAvatarUrl: PROXY, discordLinked: true }))
            .toEqual({ discordAvatarUrl: PROXY, discordLinked: true });
    });
});
