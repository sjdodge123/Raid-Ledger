import { createHash } from 'node:crypto';
import { verifyAvatarSignature } from './discord-avatar.signer';
import {
  avatarVersion,
  discordCdnAvatarUrl,
  isValidAvatarKey,
  memberDiscordAvatarUrl,
  parseAvatarSize,
} from './discord-avatar.url';

const SNOWFLAKE = '123456789012345678';
const HASH = 'a_0123456789abcdef0123456789abcdef';
const now = new Date('2026-12-11T10:00:00Z');

/** Split a minted path into its route parts and query. */
function parsePath(path: string) {
  const url = new URL(path, 'http://api.test');
  const [, route, kind, key, ver] = url.pathname.split('/');
  return { route, kind, key, ver, q: url.searchParams };
}

beforeEach(() => {
  process.env.JWT_SECRET = 'unit-test-secret-for-avatar-signing';
});

describe('discord avatar URL builder (ROK-2420 D1)', () => {
  describe('memberDiscordAvatarUrl', () => {
    const row = { id: 42, discordId: SNOWFLAKE, avatar: HASH };

    it('mints a signed u/ path that carries neither the snowflake nor the hash', () => {
      const path = memberDiscordAvatarUrl(row, { size: 32, now });
      expect(path).not.toBeNull();
      expect(path).not.toContain(SNOWFLAKE);
      expect(path).not.toContain(HASH);
      const p = parsePath(path ?? '');
      expect(p).toMatchObject({
        route: 'discord-avatars',
        kind: 'u',
        key: '42',
      });
      expect(p.ver).toBe(
        createHash('sha256').update(HASH).digest('hex').slice(0, 12),
      );
      expect(p.q.get('size')).toBe('32');
      const scope = {
        kind: 'u',
        key: '42',
        ver: p.ver ?? '',
        e: Number(p.q.get('e')),
      };
      expect(verifyAvatarSignature(scope, p.q.get('sig') ?? '', now)).toBe(
        true,
      );
    });

    it('is identical for every mint on the same UTC day (browser cache)', () => {
      const late = new Date('2026-12-11T23:59:00Z');
      expect(memberDiscordAvatarUrl(row, { now })).toBe(
        memberDiscordAvatarUrl(row, { now: late }),
      );
    });

    it.each([
      ['a local: placeholder id', { discordId: 'local:alice' }],
      ['an unlinked: placeholder id', { discordId: `unlinked:${SNOWFLAKE}` }],
      ['no Discord id', { discordId: null }],
      ['no avatar hash', { avatar: null }],
      ['a custom-URL avatar value', { avatar: 'https://example.com/a.png' }],
      ['a non-positive user id', { id: 0 }],
    ])('returns null for %s', (_label, change) => {
      expect(memberDiscordAvatarUrl({ ...row, ...change }, { now })).toBeNull();
    });
  });
});

describe('discord avatar URL helpers (ROK-2420 D1)', () => {
  it('builds the upstream URL on the constant Discord CDN host, png only', () => {
    expect(discordCdnAvatarUrl({ discordId: SNOWFLAKE, hash: HASH }, 128)).toBe(
      `https://cdn.discordapp.com/avatars/${SNOWFLAKE}/${HASH}.png?size=128`,
    );
  });

  it('avatarVersion is 12 lowercase hex chars', () => {
    expect(avatarVersion(HASH)).toMatch(/^[0-9a-f]{12}$/);
  });

  it.each([
    [undefined, 64],
    ['32', 32],
    ['64', 64],
    ['128', 128],
    ['100', null],
    ['064', null],
    ['', null],
    ['256', null],
  ])('parseAvatarSize(%p) → %p', (raw, want) => {
    expect(parseAvatarSize(raw)).toBe(want);
  });

  it.each([
    ['u', '1', true],
    ['u', '0', false],
    ['u', '01', false],
    ['u', '-1', false],
    ['u', '1a', false],
    ['u', '12345678901', false],
    ['r', 'A'.repeat(22), true],
    ['r', 'A'.repeat(21), false],
    ['r', `${'A'.repeat(21)}=`, false],
  ] as const)('isValidAvatarKey(%s, %p) → %p', (kind, key, want) => {
    expect(isValidAvatarKey(kind, key)).toBe(want);
  });
});
