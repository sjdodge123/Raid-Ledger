import {
  avatarUrlExpiry,
  signAvatarScope,
  verifyAvatarSignature,
} from './discord-avatar.signer';

const at = (iso: string) => new Date(iso);
const epoch = (iso: string) => Math.floor(Date.parse(iso) / 1000);

const original = process.env.JWT_SECRET;
beforeEach(() => {
  process.env.JWT_SECRET = 'unit-test-secret-for-avatar-signing';
});
afterAll(() => {
  if (original === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = original;
});

const mintedAt = at('2026-12-11T10:00:00Z');
const scope = (e = avatarUrlExpiry(mintedAt)) => ({
  kind: 'u',
  key: '42',
  ver: 'abcdef012345',
  e,
});

describe('discord avatar signer (ROK-2420 W1)', () => {
  describe('avatarUrlExpiry', () => {
    it.each([
      ['2026-12-11T00:00:00Z'],
      ['2026-12-11T10:00:00Z'],
      ['2026-12-11T23:59:59Z'],
    ])('is the end of the next UTC day for %s', (iso) => {
      expect(avatarUrlExpiry(at(iso))).toBe(epoch('2026-12-13T00:00:00Z'));
    });
  });

  it('verifies a signature it minted', () => {
    const s = scope();
    expect(verifyAvatarSignature(s, signAvatarScope(s), mintedAt)).toBe(true);
  });

  it('still accepts yesterday’s URL (current + previous day)', () => {
    const s = scope();
    const nextDayLate = at('2026-12-12T23:59:00Z');
    expect(verifyAvatarSignature(s, signAvatarScope(s), nextDayLate)).toBe(
      true,
    );
  });
});

describe('discord avatar signer rejections (ROK-2420 W1)', () => {
  it('rejects the URL once its expiry has passed', () => {
    const s = scope();
    const expired = at('2026-12-13T00:00:00Z');
    expect(verifyAvatarSignature(s, signAvatarScope(s), expired)).toBe(false);
  });

  it('rejects a correctly signed far-future expiry the server never mints', () => {
    const s = scope(avatarUrlExpiry(mintedAt) + 86_400);
    expect(verifyAvatarSignature(s, signAvatarScope(s), mintedAt)).toBe(false);
  });

  it.each([
    ['kind', { kind: 'r' }],
    ['key', { key: '43' }],
    ['ver', { ver: 'abcdef012346' }],
  ])('rejects a signature reused with another %s', (_label, change) => {
    const sig = signAvatarScope(scope());
    expect(
      verifyAvatarSignature({ ...scope(), ...change }, sig, mintedAt),
    ).toBe(false);
  });

  it('rejects a signature minted under another JWT_SECRET', () => {
    const sig = signAvatarScope(scope());
    process.env.JWT_SECRET = 'a-rotated-secret';
    expect(verifyAvatarSignature(scope(), sig, mintedAt)).toBe(false);
  });

  it.each([[''], ['short'], ['!'.repeat(43)], ['A'.repeat(44)]])(
    'rejects a malformed signature %p',
    (sig) => {
      expect(verifyAvatarSignature(scope(), sig, mintedAt)).toBe(false);
    },
  );

  it('throws when JWT_SECRET is missing rather than signing with nothing', () => {
    delete process.env.JWT_SECRET;
    expect(() => signAvatarScope(scope())).toThrow('JWT_SECRET is not set');
  });
});
