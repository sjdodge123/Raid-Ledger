/**
 * ROK-2411 — "a player proves they own their Twitch channel by signing in
 * with Twitch": start → hop → Twitch → callback over HTTP, real DB, the
 * harness Redis. This file: the happy path and the gates before Twitch is
 * asked anything (I1–I7, I14–I16). After a valid state — secrets, write
 * outcomes, refusals, re-verify (I8–I11, I17–I22) — lives in
 * `twitch-link-callback.integration.spec.ts`; I12/I13 in
 * `links/twitch-verification.integration.spec.ts`.
 *
 * Twitch is `jest.spyOn(global, 'fetch')` (see the helpers). Lifecycle per
 * TESTING.md via `useTwitchLinkHarness` (no `afterAll` truncate).
 */
import { createHash } from 'node:crypto';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import { IMPERSONATION_SIGNIN_METHODS_MESSAGE } from '../../../auth/impersonation-guard.helpers';
import { LinkNonceService } from '../../../auth/link-nonce.service';
import {
  ACCESS_TOKEN,
  AUTHORIZE_HOST,
  AVAILABLE,
  CALLBACK,
  CLIENT_ID,
  CLIENT_SECRET,
  NONCE_COOKIE,
  REDIRECT_URI,
  START,
  auth,
  hop,
  land,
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
  verifyFlow,
  type Member,
} from './twitch-link.integration.spec-helpers';
import {
  expiredLanding,
  useTwitchLinkHarness,
} from './twitch-link-harness.integration.spec-helpers';

const h = useTwitchLinkHarness('twlink');

describe('I1 — a signed-in player verifies their channel (AC1)', () => {
  it('lands on the integrations card and stores the Twitch id, lower-cased login and verified_at', async () => {
    const me = await h.member();
    stubTwitch(okStub('1234', 'StreamerName'));
    const at = await toTwitch(h.app, me.token);
    const out = await land(
      h.app,
      { code: 'tw-code-1', state: at.state },
      at.cookie,
    );
    expect(out.status).toBe(302);
    expect(out.location).toBe(successLanding());
    expect(await twitchSummaryOf(h.app, me.id)).toEqual({
      handle: 'streamername',
      twitchUserId: '1234',
      verified: true,
      announceOptIn: false,
    });
  });

  it('sends Twitch the exchange, validate and revoke requests the spec gives', async () => {
    const me = await h.member();
    const tw = stubTwitch(okStub('1234', 'StreamerName'));
    expect((await verifyFlow(h.app, me, 'tw-code-1')).linked).toBe('success');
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
    const me = await h.member();
    stubTwitch(okStub('1234', 'StreamerName'));
    const started = await startLink(h.app, me.token);
    expect(started.expiresIn).toBe(120);
    expect(started.cookie).toBe(
      `${NONCE_COOKIE}=${createHash('sha256').update(started.nonce).digest('hex')}`,
    );
    const res = await hop(h.app, started.nonce, started.cookie);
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
    const me = await h.member();
    expect(await twitchRowOf(h.app, me.id)).toBeNull();
    stubTwitch(okStub('777001', 'freshchannel'));
    expect((await verifyFlow(h.app, me)).location).toBe(successLanding());
    expect(await twitchSummaryOf(h.app, me.id)).toMatchObject({
      handle: 'freshchannel',
      twitchUserId: '777001',
      verified: true,
    });
  });

  it('a typed row of another user with the same login is left alone (OQ3)', async () => {
    const other = await h.member();
    await seedTwitchRow(h.app, other.id, { handle: 'sharedlogin' });
    const me = await h.member();
    stubTwitch(okStub('777002', 'sharedlogin'));
    expect((await verifyFlow(h.app, me)).linked).toBe('success');
    expect(await twitchSummaryOf(h.app, other.id)).toEqual({
      handle: 'sharedlogin',
      twitchUserId: null,
      verified: false,
      announceOptIn: false,
    });
  });
});

describe('I2 — start needs a session and an empty body (AC2)', () => {
  it('no JWT → 401', async () => {
    expect((await h.app.request.post(START).send({})).status).toBe(401);
  });

  it.each([[{ token: 'x' }], [{ returnTo: '/profile' }], [{ extra: 1 }]])(
    'body %j → 400 with no nonce cookie',
    async (body) => {
      const me = await h.member();
      const res = await h.app.request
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
    const me = await h.member();
    const tw = stubTwitch(okStub('1234', 'x'));
    const started = await startLink(h.app, me.token);
    expect((await hop(h.app, started.nonce, started.cookie)).status).toBe(302);
    const second = await hop(h.app, started.nonce, started.cookie);
    expect(second.status).toBe(302);
    expect(String(second.headers.location)).toBe(expiredLanding());
    expect(tw.calls).toEqual([]);
  });

  it('I4: a nonce without its rl_link_twitch cookie lands expired, never at Twitch', async () => {
    const me = await h.member();
    const started = await startLink(h.app, me.token);
    const res = await hop(h.app, started.nonce);
    expect(res.status).toBe(302);
    expect(new URL(String(res.headers.location)).host).not.toBe(AUTHORIZE_HOST);
    expect(String(res.headers.location)).toBe(expiredLanding());
  });

  it('I5: a Discord-purpose nonce with a forged rl_link_twitch cookie lands expired', async () => {
    const me = await h.member();
    const { nonce } = h.app.app.get(LinkNonceService).mint('discord', me.id);
    const forged = `${NONCE_COOKIE}=${createHash('sha256').update(nonce).digest('hex')}`;
    const res = await hop(h.app, nonce, forged);
    expect(res.status).toBe(302);
    expect(String(res.headers.location)).toBe(expiredLanding());
  });
});

describe('I6–I7 — the callback state is checked before any call to Twitch (AC2)', () => {
  it('I6: a replayed callback lands expired and exchanges exactly once', async () => {
    const me = await h.member();
    const tw = stubTwitch(okStub('1234', 'replayer'));
    const at = await toTwitch(h.app, me.token);
    const first = await land(h.app, { code: 'c1', state: at.state }, at.cookie);
    expect(first.location).toBe(successLanding());
    const again = await land(h.app, { code: 'c2', state: at.state }, at.cookie);
    expect(again.status).toBe(302);
    expect(again.location).toBe(expiredLanding());
    expect(tw.of('exchange')).toHaveLength(1);
  });

  it('I7: a state arriving without rl_link_state_twitch lands expired, Twitch untouched', async () => {
    const me = await h.member();
    const at = await toTwitch(h.app, me.token);
    const tw = stubTwitch(okStub('1234', 'nocookie'));
    const out = await land(h.app, { code: 'c1', state: at.state });
    expect(out.status).toBe(302);
    expect(out.location).toBe(expiredLanding());
    expect(tw.calls.filter((c) => c.kind !== 'appToken')).toEqual([]);
    expect(await twitchRowOf(h.app, me.id)).toBeNull();
  });

  it('I7: a tampered state lands expired, Twitch untouched', async () => {
    const me = await h.member();
    const at = await toTwitch(h.app, me.token);
    const tw = stubTwitch(okStub('1234', 'tampered'));
    const [head, body, sig] = at.state.split('.');
    const payload = must(body, 'state payload');
    const mid = Math.floor(payload.length / 2);
    const flip = payload[mid] === 'A' ? 'B' : 'A';
    const tampered = `${head}.${payload.slice(0, mid)}${flip}${payload.slice(mid + 1)}.${sig}`;
    const out = await land(h.app, { code: 'c1', state: tampered }, at.cookie);
    expect(out.status).toBe(302);
    expect(out.location).toBe(expiredLanding());
    expect(tw.calls.filter((c) => c.kind !== 'appToken')).toEqual([]);
    expect(await twitchRowOf(h.app, me.id)).toBeNull();
  });

  it('a callback with no code lands expired, Twitch untouched', async () => {
    const me = await h.member();
    const at = await toTwitch(h.app, me.token);
    const tw = stubTwitch(okStub('1234', 'nocode'));
    const out = await land(h.app, { state: at.state }, at.cookie);
    expect(out.location).toBe(expiredLanding());
    expect(tw.of('exchange')).toEqual([]);
  });
});

describe('I14 — an impersonation session cannot start a verify (AC6)', () => {
  it('start → 403 with the sign-in methods message and no rl_link_twitch cookie', async () => {
    const target = await h.member();
    const token = await signTestAccessToken(h.app, {
      sub: target.id,
      username: h.lastName,
      impersonatedBy: h.app.seed.adminUser.id,
    });
    const res = await h.app.request.post(START).set(auth(token)).send({});
    expect(res.status).toBe(403);
    expect((res.body as { message?: unknown }).message).toBe(
      IMPERSONATION_SIGNIN_METHODS_MESSAGE,
    );
    expect(setCookies(res).has(NONCE_COOKIE)).toBe(false);
  });
});

describe('I15–I16 — unavailable: plugin off or no credentials (AC7)', () => {
  it('available → { available: true } with the plugin active and credentials present', async () => {
    const me = await h.member();
    const res = await h.app.request.get(AVAILABLE).set(auth(me.token));
    expect({ status: res.status, body: res.body as unknown }).toEqual({
      status: 200,
      body: { available: true },
    });
  });

  it('available needs a session', async () => {
    expect((await h.app.request.get(AVAILABLE)).status).toBe(401);
  });

  async function assertUnavailable(
    me: Member,
    nonce: string,
    state: string,
    cookie: string,
  ) {
    const tw = stubTwitch(okStub('1234', 'offline'));
    expect(
      (await h.app.request.post(START).set(auth(me.token)).send({})).status,
    ).toBe(404);
    expect((await hop(h.app, nonce)).status).toBe(404);
    const cb = await h.app.request
      .get(CALLBACK)
      .query({ code: 'c1', state })
      .set('Cookie', cookie);
    expect(cb.status).toBe(404);
    const avail = await h.app.request.get(AVAILABLE).set(auth(me.token));
    expect({ status: avail.status, body: avail.body as unknown }).toEqual({
      status: 200,
      body: { available: false },
    });
    expect(tw.of('exchange')).toEqual([]);
    expect(await twitchRowOf(h.app, me.id)).toBeNull();
  }

  it('I15: with the plugin deactivated, start/hop/callback 404 and available is false', async () => {
    const me = await h.member();
    const at = await toTwitch(h.app, me.token);
    const spare = await startLink(h.app, me.token);
    await setPluginActive(h.app, false);
    try {
      await assertUnavailable(me, spare.nonce, at.state, at.cookie);
    } finally {
      await setPluginActive(h.app, true);
    }
  });

  it('I16: with no Twitch credentials, start/hop/callback 404 and available is false', async () => {
    const me = await h.member();
    const at = await toTwitch(h.app, me.token);
    const spare = await startLink(h.app, me.token);
    setCredentials(h.app, false);
    await assertUnavailable(me, spare.nonce, at.state, at.cookie);
  });
});
