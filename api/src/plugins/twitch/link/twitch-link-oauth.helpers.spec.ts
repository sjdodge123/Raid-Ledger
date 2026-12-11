/**
 * ROK-2411 unit — Test Plan U1–U4: the authorize URL, the redirect URI,
 * the signed state round trip and the validate parser.
 */
import { JwtService } from '@nestjs/jwt';
import {
  TWITCH_LINK_CANCELLED_MESSAGE,
  TWITCH_LINK_FAILED_MESSAGE,
  TWITCH_LINK_TAKEN_MESSAGE,
} from '@raid-ledger/contract';
import { signPurposeJwt } from '../../../auth/purpose-jwt.helpers';
import { LINK_REQUEST_EXPIRED_MESSAGE } from '../../../auth/link-nonce.service';
import {
  TWITCH_LINK_SCOPE,
  buildTwitchAuthorizeUrl,
  parseTwitchValidation,
  signTwitchLinkState,
  twitchLinkRedirectUri,
  twitchLinkResultUrl,
  verifyTwitchLinkState,
} from './twitch-link-oauth.helpers';

const jwt = new JwtService({});
const prevSecret = process.env.JWT_SECRET;

beforeAll(() => {
  process.env.JWT_SECRET = 'unit-secret-rok-2411';
});

afterAll(() => {
  if (prevSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = prevSecret;
});

describe('U1 — authorize URL', () => {
  const url = buildTwitchAuthorizeUrl({
    clientId: 'cid',
    redirectUri: 'https://host/api/auth/twitch/link/callback',
    state: 'st.at.e',
  });
  const parsed = new URL(url);

  it('targets Twitch authorize with exactly the six parameters', () => {
    expect(`${parsed.origin}${parsed.pathname}`).toBe(
      'https://id.twitch.tv/oauth2/authorize',
    );
    expect([...parsed.searchParams.keys()].sort()).toEqual([
      'client_id',
      'force_verify',
      'redirect_uri',
      'response_type',
      'scope',
      'state',
    ]);
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      client_id: 'cid',
      redirect_uri: 'https://host/api/auth/twitch/link/callback',
      response_type: 'code',
      scope: '',
      state: 'st.at.e',
      force_verify: 'true',
    });
  });

  it('asks for no scope: one empty scope parameter', () => {
    expect(TWITCH_LINK_SCOPE).toBe('');
    expect(parsed.searchParams.getAll('scope')).toEqual(['']);
    expect(url).toMatch(/[?&]scope=(&|$)/);
  });
});

describe('U2 — redirect URI', () => {
  it('reuses the Discord callback API base', () => {
    expect(
      twitchLinkRedirectUri(
        'https://host/api/auth/discord/callback',
        'https://host',
      ),
    ).toBe('https://host/api/auth/twitch/link/callback');
  });

  it('dev: http://localhost:3000', () => {
    expect(
      twitchLinkRedirectUri(
        'http://localhost:3000/auth/discord/callback',
        'http://localhost:5173',
      ),
    ).toBe('http://localhost:3000/auth/twitch/link/callback');
  });

  it('a custom Discord callback falls back to <CLIENT_URL>/api', () => {
    expect(
      twitchLinkRedirectUri('https://auth.example/cb', 'https://rl.example/'),
    ).toBe('https://rl.example/api/auth/twitch/link/callback');
  });
});

describe('U3 — signed state', () => {
  it('round trips r, n and uid', () => {
    const { state, n } = signTwitchLinkState(jwt, { r: 'bind', uid: 42 });
    expect(n).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifyTwitchLinkState(jwt, state)).toEqual({
      r: 'bind',
      n,
      uid: 42,
    });
  });

  it('a state signed for another purpose is refused', () => {
    const foreign = signPurposeJwt(
      jwt,
      'google-signin-state',
      { r: 'bind', n: 'seed', uid: 42 },
      600,
    );
    expect(verifyTwitchLinkState(jwt, foreign)).toBeNull();
  });

  it('a state signed with the raw JWT_SECRET (not the purpose key) is refused', () => {
    const raw = jwt.sign(
      { r: 'bind', n: 'seed', uid: 42 },
      {
        secret: process.env.JWT_SECRET ?? 'unit-secret-rok-2411',
        expiresIn: 600,
        jwtid: 'raw-secret-jti',
      },
    );
    expect(verifyTwitchLinkState(jwt, raw)).toBeNull();
  });

  it('an expired state is refused', () => {
    const expired = signPurposeJwt(
      jwt,
      'twitch-link-state',
      { r: 'bind', n: 'seed', uid: 42 },
      -10,
    );
    expect(verifyTwitchLinkState(jwt, expired)).toBeNull();
  });

  it.each([
    ['missing uid', { r: 'bind', n: 'seed' }],
    ['non-integer uid', { r: 'bind', n: 'seed', uid: 1.5 }],
    ['missing r', { n: 'seed', uid: 3 }],
    ['missing n', { r: 'bind', uid: 3 }],
  ])('%s is refused', (_label, payload) => {
    const token = signPurposeJwt(jwt, 'twitch-link-state', payload, 600);
    expect(verifyTwitchLinkState(jwt, token)).toBeNull();
  });

  it.each([[undefined], [''], [42], ['x'.repeat(3000)], ['not.a.jwt']])(
    'garbage %p is refused',
    (token) => {
      expect(verifyTwitchLinkState(jwt, token)).toBeNull();
    },
  );
});

describe('U4 — validate parser', () => {
  const ok = { client_id: 'cid', user_id: '1234', login: 'StreamerName' };

  it('accepts our token and lower-cases the login', () => {
    expect(parseTwitchValidation(ok, 'cid')).toEqual({
      twitchUserId: '1234',
      login: 'streamername',
    });
  });

  it.each([
    ['a foreign client_id', { ...ok, client_id: 'other' }],
    ['a non-numeric user_id', { ...ok, user_id: '12ab' }],
    ['a numeric (not string) user_id', { ...ok, user_id: 1234 }],
    ['a 21-digit user_id', { ...ok, user_id: '1'.repeat(21) }],
    ['an over-long login', { ...ok, login: 'a'.repeat(26) }],
    ['a login outside the charset', { ...ok, login: 'bad-login' }],
    ['an empty login', { ...ok, login: '' }],
    ['a missing login', { client_id: 'cid', user_id: '1234' }],
  ])('rejects %s', (_label, body) => {
    expect(parseTwitchValidation(body, 'cid')).toBeNull();
  });

  it.each([[null], ['text'], [[]]])('rejects a non-object %p', (body) => {
    expect(parseTwitchValidation(body, 'cid')).toBeNull();
  });
});

describe('landing URLs', () => {
  it('success and error land on #streaming-links', () => {
    expect(twitchLinkResultUrl('http://localhost:5173/')).toBe(
      'http://localhost:5173/profile/integrations?linked=success&provider=twitch#streaming-links',
    );
    expect(twitchLinkResultUrl('http://localhost:5173', 'a b&c')).toBe(
      'http://localhost:5173/profile/integrations?linked=error&provider=twitch&code=link_failed#streaming-links',
    );
  });

  // ROK-2448: the landing carries a code, never the refusal text.
  it.each([
    [TWITCH_LINK_TAKEN_MESSAGE, 'twitch_taken'],
    [TWITCH_LINK_CANCELLED_MESSAGE, 'twitch_cancelled'],
    [TWITCH_LINK_FAILED_MESSAGE, 'link_failed'],
    [LINK_REQUEST_EXPIRED_MESSAGE, 'link_expired'],
  ])('maps %s to code=%s', (message, code) => {
    const url = new URL(twitchLinkResultUrl('http://localhost:5173', message));
    expect(url.searchParams.get('code')).toBe(code);
    expect(url.searchParams.get('message')).toBeNull();
  });
});
