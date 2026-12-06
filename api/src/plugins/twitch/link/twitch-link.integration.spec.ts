/**
 * ROK-2411 — "a player proves they own their Twitch channel by signing in
 * with Twitch": start → hop → Twitch → callback over HTTP, real DB, the
 * harness Redis. Spec Test Plan I1–I11, I14–I20 (I12/I13 live in
 * `links/twitch-verification.integration.spec.ts`).
 *
 * TDD: written before the implementation. Twitch is `jest.spyOn(global,
 * 'fetch')` (see the helpers); no twitch link source is imported, so this
 * compiles today and fails on its status/landing assertions.
 *
 * Lifecycle per TESTING.md: `getTestApp()` once, `truncateAllTables()` in
 * `beforeEach`, no `afterAll` truncate.
 */
import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { eq } from 'drizzle-orm';
import {
  TWITCH_LINK_CANCELLED_MESSAGE,
  TWITCH_LINK_FAILED_MESSAGE,
  TWITCH_LINK_TAKEN_MESSAGE,
} from '@raid-ledger/contract';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { truncateAllTables } from '../../../common/testing/integration-helpers';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import * as schema from '../../../drizzle/schema';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { IMPERSONATION_SIGNIN_METHODS_MESSAGE } from '../../../auth/impersonation-guard.helpers';
import {
  LINK_REQUEST_EXPIRED_MESSAGE,
  LinkNonceService,
} from '../../../auth/link-nonce.service';
import {
  ACCESS_TOKEN,
  AUTHORIZE_HOST,
  AVAILABLE,
  CALLBACK,
  CLIENT_ID,
  CLIENT_SECRET,
  NONCE_COOKIE,
  REDIRECT_URI,
  REFRESH_TOKEN,
  START,
  auth,
  errorLanding,
  hop,
  land,
  makeMember,
  must,
  okStub,
  seedTwitchRow,
  setCookies,
  setCredentials,
  setPluginActive,
  startLink,
  stubTwitch,
  successLanding,
  toTwitch,
  twitchRowOf,
  twitchSummaryOf,
  validateBody,
  verifyFlow,
  type Member,
} from './twitch-link.integration.spec-helpers';

let testApp: TestApp;
let redis: Redis;
let seq = 0;

beforeAll(async () => {
  testApp = await getTestApp();
  redis = testApp.app.get<Redis>(REDIS_CLIENT);
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  await setPluginActive(testApp, true);
  setCredentials(testApp, true);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function member(): Promise<Member> {
  seq += 1;
  return makeMember(testApp, `twlink-${seq}`);
}

const expiredLanding = () => errorLanding(LINK_REQUEST_EXPIRED_MESSAGE);

describe('I1 — a signed-in player verifies their channel (AC1)', () => {
  it('lands on the integrations card and stores the Twitch id, lower-cased login and verified_at', async () => {
    const me = await member();
    stubTwitch(okStub('1234', 'StreamerName'));
    const at = await toTwitch(testApp, me.token);
    const out = await land(
      testApp,
      { code: 'tw-code-1', state: at.state },
      at.cookie,
    );
    expect(out.status).toBe(302);
    expect(out.location).toBe(successLanding());
    expect(await twitchSummaryOf(testApp, me.id)).toEqual({
      handle: 'streamername',
      twitchUserId: '1234',
      verified: true,
      announceOptIn: false,
    });
  });

  it('sends Twitch the exchange, validate and revoke requests the spec gives', async () => {
    const me = await member();
    const tw = stubTwitch(okStub('1234', 'StreamerName'));
    expect((await verifyFlow(testApp, me, 'tw-code-1')).linked).toBe('success');
    const [exchange] = tw.of('exchange');
    expect(tw.of('exchange')).toHaveLength(1);
    expect(exchange?.method).toBe('POST');
    expect(exchange?.form).toEqual({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code: 'tw-code-1',
      grant_type: 'authorization_code',
      redirect_uri: REDIRECT_URI,
    });
    expect(tw.of('validate')).toHaveLength(1);
    expect(tw.of('validate')[0]?.authorization).toBe(`OAuth ${ACCESS_TOKEN}`);
    expect(tw.of('revoke')).toHaveLength(1);
    expect(tw.of('revoke')[0]?.method).toBe('POST');
    expect(tw.of('revoke')[0]?.form).toEqual({
      client_id: CLIENT_ID,
      token: ACCESS_TOKEN,
    });
  });

  it('start mints a 120 s nonce + rl_link_twitch; the hop 302s to a no-scope Twitch authorize URL', async () => {
    const me = await member();
    stubTwitch(okStub('1234', 'StreamerName'));
    const started = await startLink(testApp, me.token);
    expect(started.expiresIn).toBe(120);
    expect(started.cookie).toBe(
      `${NONCE_COOKIE}=${createHash('sha256').update(started.nonce).digest('hex')}`,
    );
    const res = await hop(testApp, started.nonce, started.cookie);
    expect(res.status).toBe(302);
    expect(String(res.headers['cache-control'])).toContain('no-store');
    expect(String(res.headers['referrer-policy'])).toBe('no-referrer');
    const location = String(res.headers.location);
    const url = new URL(location);
    expect(`${url.protocol}//${url.host}${url.pathname}`).toBe(
      `https://${AUTHORIZE_HOST}/oauth2/authorize`,
    );
    expect([...url.searchParams.keys()].sort()).toEqual([
      'client_id',
      'force_verify',
      'redirect_uri',
      'response_type',
      'scope',
      'state',
    ]);
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('force_verify')).toBe('true');
    expect(url.searchParams.getAll('scope')).toEqual(['']);
    expect(location).toMatch(/[?&]scope=(&|$)/);
    expect(url.searchParams.get('state')).toEqual(expect.any(String));
  });

  it('a player with no typed handle gets a row created by the verify (D4)', async () => {
    const me = await member();
    expect(await twitchRowOf(testApp, me.id)).toBeNull();
    stubTwitch(okStub('777001', 'freshchannel'));
    expect((await verifyFlow(testApp, me)).location).toBe(successLanding());
    expect(await twitchSummaryOf(testApp, me.id)).toMatchObject({
      handle: 'freshchannel',
      twitchUserId: '777001',
      verified: true,
    });
  });

  it('a typed row of another user with the same login is left alone (OQ3)', async () => {
    const other = await member();
    await seedTwitchRow(testApp, other.id, { handle: 'sharedlogin' });
    const me = await member();
    stubTwitch(okStub('777002', 'sharedlogin'));
    expect((await verifyFlow(testApp, me)).linked).toBe('success');
    expect(await twitchSummaryOf(testApp, other.id)).toEqual({
      handle: 'sharedlogin',
      twitchUserId: null,
      verified: false,
      announceOptIn: false,
    });
  });
});

describe('I2 — start needs a session and an empty body (AC2)', () => {
  it('no JWT → 401', async () => {
    expect((await testApp.request.post(START).send({})).status).toBe(401);
  });

  it.each([[{ token: 'x' }], [{ returnTo: '/profile' }], [{ extra: 1 }]])(
    'body %j → 400 with no nonce cookie',
    async (body) => {
      const me = await member();
      const res = await testApp.request
        .post(START)
        .set(auth(me.token))
        .send(body);
      expect(res.status).toBe(400);
      expect(setCookies(res).has(NONCE_COOKIE)).toBe(false);
    },
  );
});

describe('I3–I5 — the hop nonce (AC2)', () => {
  it('I3: the nonce is single-use — the second hop lands expired', async () => {
    const me = await member();
    const tw = stubTwitch(okStub('1234', 'x'));
    const started = await startLink(testApp, me.token);
    expect((await hop(testApp, started.nonce, started.cookie)).status).toBe(
      302,
    );
    const second = await hop(testApp, started.nonce, started.cookie);
    expect(second.status).toBe(302);
    expect(String(second.headers.location)).toBe(expiredLanding());
    expect(tw.calls).toEqual([]);
  });

  it('I4: a nonce without its rl_link_twitch cookie lands expired, never at Twitch', async () => {
    const me = await member();
    const started = await startLink(testApp, me.token);
    const res = await hop(testApp, started.nonce);
    expect(res.status).toBe(302);
    expect(new URL(String(res.headers.location)).host).not.toBe(AUTHORIZE_HOST);
    expect(String(res.headers.location)).toBe(expiredLanding());
  });

  it('I5: a Discord-purpose nonce with a forged rl_link_twitch cookie lands expired', async () => {
    const me = await member();
    const { nonce } = testApp.app.get(LinkNonceService).mint('discord', me.id);
    const forged = `${NONCE_COOKIE}=${createHash('sha256').update(nonce).digest('hex')}`;
    const res = await hop(testApp, nonce, forged);
    expect(res.status).toBe(302);
    expect(String(res.headers.location)).toBe(expiredLanding());
  });
});

describe('I6–I7 — the callback state is checked before any call to Twitch (AC2)', () => {
  it('I6: a replayed callback lands expired and exchanges exactly once', async () => {
    const me = await member();
    const tw = stubTwitch(okStub('1234', 'replayer'));
    const at = await toTwitch(testApp, me.token);
    const first = await land(
      testApp,
      { code: 'c1', state: at.state },
      at.cookie,
    );
    expect(first.location).toBe(successLanding());
    const again = await land(
      testApp,
      { code: 'c2', state: at.state },
      at.cookie,
    );
    expect(again.status).toBe(302);
    expect(again.location).toBe(expiredLanding());
    expect(tw.of('exchange')).toHaveLength(1);
  });

  it('I7: a state arriving without rl_link_state_twitch lands expired, Twitch untouched', async () => {
    const me = await member();
    const at = await toTwitch(testApp, me.token);
    const tw = stubTwitch(okStub('1234', 'nocookie'));
    const out = await land(testApp, { code: 'c1', state: at.state });
    expect(out.status).toBe(302);
    expect(out.location).toBe(expiredLanding());
    expect(tw.calls.filter((c) => c.kind !== 'appToken')).toEqual([]);
    expect(await twitchRowOf(testApp, me.id)).toBeNull();
  });

  it('I7: a tampered state lands expired, Twitch untouched', async () => {
    const me = await member();
    const at = await toTwitch(testApp, me.token);
    const tw = stubTwitch(okStub('1234', 'tampered'));
    const [head, body, sig] = at.state.split('.');
    const payload = must(body, 'state payload');
    const mid = Math.floor(payload.length / 2);
    const flip = payload[mid] === 'A' ? 'B' : 'A';
    const tampered = `${head}.${payload.slice(0, mid)}${flip}${payload.slice(mid + 1)}.${sig}`;
    const out = await land(testApp, { code: 'c1', state: tampered }, at.cookie);
    expect(out.status).toBe(302);
    expect(out.location).toBe(expiredLanding());
    expect(tw.calls.filter((c) => c.kind !== 'appToken')).toEqual([]);
    expect(await twitchRowOf(testApp, me.id)).toBeNull();
  });

  it('a callback with no code lands expired, Twitch untouched', async () => {
    const me = await member();
    const at = await toTwitch(testApp, me.token);
    const tw = stubTwitch(okStub('1234', 'nocode'));
    const out = await land(testApp, { state: at.state }, at.cookie);
    expect(out.location).toBe(expiredLanding());
    expect(tw.of('exchange')).toEqual([]);
  });
});

describe('I8–I9 — no Twitch token or code is stored or logged (AC3)', () => {
  const CODE = 'tw-code-SECRET-8a7b6c';

  it('I8: neither the row nor any Redis key/value holds the token, refresh token or code', async () => {
    const me = await member();
    stubTwitch(okStub('4242', 'secretkeeper'));
    expect((await verifyFlow(testApp, me, CODE)).location).toBe(
      successLanding(),
    );
    const row = must(await twitchRowOf(testApp, me.id), 'verified row');
    const stored = [JSON.stringify(row)];
    for (const key of await redis.keys('*')) {
      stored.push(key);
      stored.push(String(await redis.get(key).catch(() => '')));
    }
    const all = stored.join('\n');
    for (const secret of [ACCESS_TOKEN, REFRESH_TOKEN, CODE]) {
      expect(all).not.toContain(secret);
    }
  });

  const LEVELS = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const;

  function spyLogger(): () => string {
    const spies: jest.SpyInstance[] = LEVELS.flatMap((level) => [
      jest.spyOn(Logger.prototype, level),
      jest.spyOn(Logger, level),
    ]);
    const show = (arg: unknown): string => {
      if (arg instanceof Error) return `${arg.message}\n${arg.stack ?? ''}`;
      try {
        return JSON.stringify(arg) ?? String(arg);
      } catch {
        return String(arg);
      }
    };
    return () =>
      spies
        .flatMap((s) => s.mock.calls.flat().map((arg: unknown) => show(arg)))
        .join('\n');
  }

  it('I9: success and exchange-failure flows log by reason only, never a secret or an identity', async () => {
    const logged = spyLogger();
    const me = await member();
    const TW_ID = '918273645501';
    const LOGIN = 'QuietLogin77';
    stubTwitch(okStub(TW_ID, LOGIN));
    const started = await startLink(testApp, me.token);
    const hopped = await hop(testApp, started.nonce, started.cookie);
    const state = must(
      new URL(String(hopped.headers.location)).searchParams.get('state'),
      'state',
    );
    const cookie = must(
      setCookies(hopped).get('rl_link_state_twitch'),
      'state cookie',
    );
    const ok = await land(testApp, { code: CODE, state }, cookie);
    expect(ok.location).toBe(successLanding());

    stubTwitch({
      exchange: { status: 500, json: { message: `boom ${CODE}` } },
    });
    const bad = await toTwitch(testApp, me.token);
    const failed = await land(
      testApp,
      { code: `${CODE}-2`, state: bad.state },
      bad.cookie,
    );
    expect(failed.location).toBe(errorLanding(TWITCH_LINK_FAILED_MESSAGE));

    const text = logged();
    expect(text).toContain(`twitch-link ok user=${me.id}`);
    expect(text).toContain('twitch-link exchange failed status=500');
    const forbidden = [
      ACCESS_TOKEN,
      REFRESH_TOKEN,
      CODE,
      state,
      bad.state,
      started.nonce,
      LOGIN,
      LOGIN.toLowerCase(),
      TW_ID,
    ];
    for (const secret of forbidden) expect(text).not.toContain(secret);
  });

  it('I21: the caller deleted mid-flow (FK failure on the write) lands EXPIRED, writes nothing and logs no Twitch data (M1)', async () => {
    const me = await member();
    const TW_ID = '774411229933';
    const LOGIN = 'VanishingLogin42';
    const stub = okStub(TW_ID, LOGIN);
    stub.onValidate = async () => {
      await testApp.db.delete(schema.users).where(eq(schema.users.id, me.id));
    };
    stubTwitch(stub);
    const at = await toTwitch(testApp, me.token);
    const logged = spyLogger();
    const out = await land(testApp, { code: CODE, state: at.state }, at.cookie);
    expect(out.status).toBe(302);
    expect(out.location).toBe(expiredLanding());
    expect(await twitchRowOf(testApp, me.id)).toBeNull();
    const text = logged();
    expect(text).toContain('twitch-link refused reason=gone');
    const forbidden = [
      ACCESS_TOKEN,
      REFRESH_TOKEN,
      CODE,
      at.state,
      LOGIN,
      LOGIN.toLowerCase(),
      TW_ID,
    ];
    for (const secret of forbidden) expect(text).not.toContain(secret);
  });
});

describe('I10–I11 — one Raid Ledger user per Twitch account (AC4)', () => {
  it('I10: a Twitch id verified by user B is refused for user A; both rows unchanged', async () => {
    const b = await member();
    const verifiedAt = new Date('2026-12-01T10:00:00.000Z');
    await seedTwitchRow(testApp, b.id, {
      handle: 'streamername',
      twitchUserId: '1234',
      verifiedAt,
      announceOptIn: true,
    });
    const a = await member();
    await seedTwitchRow(testApp, a.id, { handle: 'atyped' });
    stubTwitch(okStub('1234', 'StreamerName'));
    const out = await verifyFlow(testApp, a);
    expect(out.status).toBe(302);
    expect(out.location).toBe(errorLanding(TWITCH_LINK_TAKEN_MESSAGE));
    expect(await twitchSummaryOf(testApp, a.id)).toEqual({
      handle: 'atyped',
      twitchUserId: null,
      verified: false,
      announceOptIn: false,
    });
    const bRow = must(await twitchRowOf(testApp, b.id), 'B row');
    expect(bRow.twitchUserId).toBe('1234');
    expect(bRow.verifiedAt?.toISOString()).toBe(verifiedAt.toISOString());
    expect(bRow.announceOptIn).toBe(true);
  });

  it('I11: two concurrent verifies of one Twitch id leave exactly one verified row', async () => {
    const a = await member();
    const b = await member();
    stubTwitch(okStub('1234', 'racer'));
    const atA = await toTwitch(testApp, a.token);
    const atB = await toTwitch(testApp, b.token);
    const results = await Promise.all([
      land(testApp, { code: 'ca', state: atA.state }, atA.cookie),
      land(testApp, { code: 'cb', state: atB.state }, atB.cookie),
    ]);
    expect(results.map((r) => r.location).sort()).toEqual(
      [successLanding(), errorLanding(TWITCH_LINK_TAKEN_MESSAGE)].sort(),
    );
    const holders = await testApp.db
      .select()
      .from(schema.userStreamLinks)
      .where(eq(schema.userStreamLinks.twitchUserId, '1234'));
    expect(holders).toHaveLength(1);
    expect(must(holders[0], 'holder').verifiedAt).toBeInstanceOf(Date);
  });
});

describe('I14 — an impersonation session cannot start a verify (AC6)', () => {
  it('start → 403 with the sign-in methods message and no rl_link_twitch cookie', async () => {
    const target = await member();
    const token = await signTestAccessToken(testApp, {
      sub: target.id,
      username: `twlink-${seq}`,
      impersonatedBy: testApp.seed.adminUser.id,
    });
    const res = await testApp.request.post(START).set(auth(token)).send({});
    expect(res.status).toBe(403);
    expect((res.body as { message?: unknown }).message).toBe(
      IMPERSONATION_SIGNIN_METHODS_MESSAGE,
    );
    expect(setCookies(res).has(NONCE_COOKIE)).toBe(false);
  });
});

describe('I15–I16 — unavailable: plugin off or no credentials (AC7)', () => {
  it('available → { available: true } with the plugin active and credentials present', async () => {
    const me = await member();
    const res = await testApp.request.get(AVAILABLE).set(auth(me.token));
    expect({ status: res.status, body: res.body as unknown }).toEqual({
      status: 200,
      body: { available: true },
    });
  });

  it('available needs a session', async () => {
    expect((await testApp.request.get(AVAILABLE)).status).toBe(401);
  });

  async function assertUnavailable(
    me: Member,
    nonce: string,
    state: string,
    cookie: string,
  ) {
    const tw = stubTwitch(okStub('1234', 'offline'));
    expect(
      (await testApp.request.post(START).set(auth(me.token)).send({})).status,
    ).toBe(404);
    expect((await hop(testApp, nonce)).status).toBe(404);
    const cb = await testApp.request
      .get(CALLBACK)
      .query({ code: 'c1', state })
      .set('Cookie', cookie);
    expect(cb.status).toBe(404);
    const avail = await testApp.request.get(AVAILABLE).set(auth(me.token));
    expect({ status: avail.status, body: avail.body as unknown }).toEqual({
      status: 200,
      body: { available: false },
    });
    expect(tw.of('exchange')).toEqual([]);
    expect(await twitchRowOf(testApp, me.id)).toBeNull();
  }

  it('I15: with the plugin deactivated, start/hop/callback 404 and available is false', async () => {
    const me = await member();
    const at = await toTwitch(testApp, me.token);
    const spare = await startLink(testApp, me.token);
    await setPluginActive(testApp, false);
    try {
      await assertUnavailable(me, spare.nonce, at.state, at.cookie);
    } finally {
      await setPluginActive(testApp, true);
    }
  });

  it('I16: with no Twitch credentials, start/hop/callback 404 and available is false', async () => {
    const me = await member();
    const at = await toTwitch(testApp, me.token);
    const spare = await startLink(testApp, me.token);
    setCredentials(testApp, false);
    await assertUnavailable(me, spare.nonce, at.state, at.cookie);
  });
});

describe('I17–I19 — refusals after a valid state', () => {
  it('I17: Cancel on Twitch lands CANCELLED, never reflects error_description, no exchange', async () => {
    const me = await member();
    const tw = stubTwitch(okStub('1234', 'canceller'));
    const at = await toTwitch(testApp, me.token);
    const description = 'The user denied you access <script>';
    const out = await land(
      testApp,
      {
        error: 'access_denied',
        error_description: description,
        state: at.state,
      },
      at.cookie,
    );
    expect(out.status).toBe(302);
    expect(out.location).toBe(errorLanding(TWITCH_LINK_CANCELLED_MESSAGE));
    expect(out.location).not.toContain(encodeURIComponent(description));
    expect(tw.of('exchange')).toEqual([]);
    expect(await twitchRowOf(testApp, me.id)).toBeNull();
  });

  it('an exchange failure lands FAILED and writes nothing', async () => {
    const me = await member();
    const tw = stubTwitch({
      exchange: { status: 500, json: { message: 'nope' } },
    });
    const out = await verifyFlow(testApp, me);
    expect(out.location).toBe(errorLanding(TWITCH_LINK_FAILED_MESSAGE));
    expect(tw.of('exchange')).toHaveLength(1);
    expect(await twitchRowOf(testApp, me.id)).toBeNull();
  });

  it('I18: a token minted for another app (foreign client_id) lands FAILED and writes nothing', async () => {
    const me = await member();
    const stub = okStub('1234', 'foreigner');
    stub.validate = {
      status: 200,
      json: validateBody('1234', 'foreigner', 'someone-elses-app'),
    };
    const tw = stubTwitch(stub);
    const out = await verifyFlow(testApp, me);
    expect(out.location).toBe(errorLanding(TWITCH_LINK_FAILED_MESSAGE));
    expect(await twitchRowOf(testApp, me.id)).toBeNull();
    expect(tw.of('revoke')).toHaveLength(1);
    expect(tw.of('revoke')[0]?.form.token).toBe(ACCESS_TOKEN);
  });

  it.each([
    ['a non-numeric user_id', validateBody('12ab', 'okname')],
    ['an over-long login', validateBody('1234', 'a'.repeat(26))],
    ['a login outside the charset', validateBody('1234', 'bad-login')],
  ])(
    'I18: validate with %s lands FAILED and writes nothing',
    async (_label, body) => {
      const me = await member();
      const stub = okStub('1234', 'x');
      stub.validate = { status: 200, json: body };
      const tw = stubTwitch(stub);
      expect((await verifyFlow(testApp, me)).location).toBe(
        errorLanding(TWITCH_LINK_FAILED_MESSAGE),
      );
      expect(await twitchRowOf(testApp, me.id)).toBeNull();
      expect(tw.of('revoke')).toHaveLength(1);
      expect(tw.of('revoke')[0]?.form.token).toBe(ACCESS_TOKEN);
    },
  );

  it.each([
    ['deactivated', { deactivatedAt: new Date() }],
    ['banned', { bannedAt: new Date(), banReason: 'Spamming' }],
  ] as const)(
    'I19: a user %s after the hop is refused before the exchange',
    async (_l, status) => {
      const me = await member();
      const tw = stubTwitch(okStub('1234', 'gone'));
      const at = await toTwitch(testApp, me.token);
      await testApp.db
        .update(schema.users)
        .set(status)
        .where(eq(schema.users.id, me.id));
      const out = await land(
        testApp,
        { code: 'c1', state: at.state },
        at.cookie,
      );
      expect(out.status).toBe(302);
      expect(out.linked).toBe('error');
      expect(out.location.endsWith('#streaming-links')).toBe(true);
      expect(out.location).toBe(expiredLanding());
      expect(tw.of('exchange')).toEqual([]);
      expect(await twitchRowOf(testApp, me.id)).toBeNull();
    },
  );

  it('a failed revoke still verifies (E14)', async () => {
    const me = await member();
    const stub = okStub('5150', 'revokefails');
    stub.revoke = { status: 400 };
    stubTwitch(stub);
    expect((await verifyFlow(testApp, me)).location).toBe(successLanding());
    expect(await twitchSummaryOf(testApp, me.id)).toMatchObject({
      twitchUserId: '5150',
      verified: true,
    });
  });
});

describe('I20 — re-verifying (E2, E3)', () => {
  const OLD = new Date('2026-11-01T10:00:00.000Z');

  it('a different Twitch account replaces the verification and resets announce_opt_in', async () => {
    const me = await member();
    await seedTwitchRow(testApp, me.id, {
      handle: 'oldchannel',
      twitchUserId: '1111',
      verifiedAt: OLD,
      announceOptIn: true,
    });
    stubTwitch(okStub('2222', 'NewChannel'));
    expect((await verifyFlow(testApp, me)).location).toBe(successLanding());
    expect(await twitchSummaryOf(testApp, me.id)).toEqual({
      handle: 'newchannel',
      twitchUserId: '2222',
      verified: true,
      announceOptIn: false,
    });
  });

  it('the same Twitch account keeps announce_opt_in, refreshes verified_at and the login', async () => {
    const me = await member();
    await seedTwitchRow(testApp, me.id, {
      handle: 'oldname',
      twitchUserId: '1234',
      verifiedAt: OLD,
      announceOptIn: true,
    });
    stubTwitch(okStub('1234', 'RenamedChan'));
    expect((await verifyFlow(testApp, me)).location).toBe(successLanding());
    const row = must(await twitchRowOf(testApp, me.id), 'row');
    expect({
      handle: row.handle,
      id: row.twitchUserId,
      optIn: row.announceOptIn,
    }).toEqual({
      handle: 'renamedchan',
      id: '1234',
      optIn: true,
    });
    expect(must(row.verifiedAt, 'verifiedAt').getTime()).toBeGreaterThan(
      OLD.getTime(),
    );
  });
});
