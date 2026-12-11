import { describe, it, expect, vi } from 'vitest';
import { resolveApiImageUrl } from './api-image-url';

vi.mock('./config', () => ({ API_BASE_URL: '/api' }));

describe('resolveApiImageUrl (ROK-2420 S2)', () => {
    it('prefixes the API origin onto a signed avatar proxy path', () => {
        expect(resolveApiImageUrl('/discord-avatars/u/7/3?size=64&sig=abc')).toBe('/api/discord-avatars/u/7/3?size=64&sig=abc');
    });

    it('leaves an absolute URL unchanged', () => {
        expect(resolveApiImageUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png');
    });

    it('is idempotent on an already-prefixed URL', () => {
        const once = resolveApiImageUrl('/discord-avatars/u/7/3');
        expect(resolveApiImageUrl(once)).toBe('/api/discord-avatars/u/7/3');
    });

    it('does not prefix other relative paths', () => {
        expect(resolveApiImageUrl('/avatars/custom.png')).toBe('/avatars/custom.png');
    });

    it('returns null for an empty value', () => {
        expect(resolveApiImageUrl(null)).toBeNull();
        expect(resolveApiImageUrl(undefined)).toBeNull();
        expect(resolveApiImageUrl('')).toBeNull();
    });
});
