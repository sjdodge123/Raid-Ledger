/**
 * ROK-2411 / ROK-2416 — the Twitch verify callback after a valid state, over
 * HTTP with the real DB: no secret stored or logged (I8, I9, I21), one Raid
 * Ledger user per Twitch account (I10, I11), refusals (I17–I19), re-verify
 * (I20) and a generic database failure on the write (I22). Split out of
 * `twitch-link.integration.spec.ts` (ROK-2416), which keeps start/hop/state.
 *
 * Lifecycle per TESTING.md via `useTwitchLinkHarness` (no `afterAll` truncate).
 */
import { eq } from 'drizzle-orm';
import {
  TWITCH_LINK_CANCELLED_MESSAGE,
  TWITCH_LINK_FAILED_MESSAGE,
  TWITCH_LINK_TAKEN_MESSAGE,
} from '@raid-ledger/contract';
import * as schema from '../../../drizzle/schema';
import {
  ACCESS_TOKEN,
  REFRESH_TOKEN,
  errorLanding,
  hop,
  land,
  must,
  okStub,
  seedTwitchRow,
  setCookies,
  startLink,
  stubTwitch,
  successLanding,
  toTwitch,
  twitchRowOf,
  twitchSummaryOf,
  validateBody,
  verifyFlow,
} from './twitch-link.integration.spec-helpers';
import {
  expiredLanding,
  spyLogger,
  useTwitchLinkHarness,
} from './twitch-link-harness.integration.spec-helpers';

const h = useTwitchLinkHarness('twlinkcb');

describe('I8–I9 — no Twitch token or code is stored or logged (AC3)', () => {
  const CODE = 'tw-code-SECRET-8a7b6c';

  it('I8: neither the row nor any Redis key/value holds the token, refresh token or code', async () => {
    const me = await h.member();
    stubTwitch(okStub('4242', 'secretkeeper'));
    expect((await verifyFlow(h.app, me, CODE)).location).toBe(successLanding());
    const row = must(await twitchRowOf(h.app, me.id), 'verified row');
    const stored = [JSON.stringify(row)];
    for (const key of await h.redis.keys('*')) {
      stored.push(key);
      stored.push(String(await h.redis.get(key).catch(() => '')));
    }
    const all = stored.join('\n');
    for (const secret of [ACCESS_TOKEN, REFRESH_TOKEN, CODE]) {
      expect(all).not.toContain(secret);
    }
  });

  it('I9: success and exchange-failure flows log by reason only, never a secret or an identity', async () => {
    const logged = spyLogger();
    const me = await h.member();
    const TW_ID = '918273645501';
    const LOGIN = 'QuietLogin77';
    stubTwitch(okStub(TW_ID, LOGIN));
    const started = await startLink(h.app, me.token);
    const hopped = await hop(h.app, started.nonce, started.cookie);
    const state = must(
      new URL(String(hopped.headers.location)).searchParams.get('state'),
      'state',
    );
    const cookie = must(
      setCookies(hopped).get('rl_link_state_twitch'),
      'state cookie',
    );
    const ok = await land(h.app, { code: CODE, state }, cookie);
    expect(ok.location).toBe(successLanding());

    stubTwitch({
      exchange: { status: 500, json: { message: `boom ${CODE}` } },
    });
    const bad = await toTwitch(h.app, me.token);
    const failed = await land(
      h.app,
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
    const me = await h.member();
    const TW_ID = '774411229933';
    const LOGIN = 'VanishingLogin42';
    const stub = okStub(TW_ID, LOGIN);
    stub.onValidate = async () => {
      await h.app.db.delete(schema.users).where(eq(schema.users.id, me.id));
    };
    stubTwitch(stub);
    const at = await toTwitch(h.app, me.token);
    const logged = spyLogger();
    const out = await land(h.app, { code: CODE, state: at.state }, at.cookie);
    expect(out.status).toBe(302);
    expect(out.location).toBe(expiredLanding());
    expect(await twitchRowOf(h.app, me.id)).toBeNull();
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
    const b = await h.member();
    const verifiedAt = new Date('2026-12-01T10:00:00.000Z');
    await seedTwitchRow(h.app, b.id, {
      handle: 'streamername',
      twitchUserId: '1234',
      verifiedAt,
      announceOptIn: true,
    });
    const a = await h.member();
    await seedTwitchRow(h.app, a.id, { handle: 'atyped' });
    stubTwitch(okStub('1234', 'StreamerName'));
    const out = await verifyFlow(h.app, a);
    expect(out.status).toBe(302);
    expect(out.location).toBe(errorLanding(TWITCH_LINK_TAKEN_MESSAGE));
    expect(await twitchSummaryOf(h.app, a.id)).toEqual({
      handle: 'atyped',
      twitchUserId: null,
      verified: false,
      announceOptIn: false,
    });
    const bRow = must(await twitchRowOf(h.app, b.id), 'B row');
    expect(bRow.twitchUserId).toBe('1234');
    expect(bRow.verifiedAt?.toISOString()).toBe(verifiedAt.toISOString());
    expect(bRow.announceOptIn).toBe(true);
  });

  it('I11: two concurrent verifies of one Twitch id leave exactly one verified row', async () => {
    const a = await h.member();
    const b = await h.member();
    stubTwitch(okStub('1234', 'racer'));
    const atA = await toTwitch(h.app, a.token);
    const atB = await toTwitch(h.app, b.token);
    const results = await Promise.all([
      land(h.app, { code: 'ca', state: atA.state }, atA.cookie),
      land(h.app, { code: 'cb', state: atB.state }, atB.cookie),
    ]);
    expect(results.map((r) => r.location).sort()).toEqual(
      [successLanding(), errorLanding(TWITCH_LINK_TAKEN_MESSAGE)].sort(),
    );
    const holders = await h.app.db
      .select()
      .from(schema.userStreamLinks)
      .where(eq(schema.userStreamLinks.twitchUserId, '1234'));
    expect(holders).toHaveLength(1);
    expect(must(holders[0], 'holder').verifiedAt).toBeInstanceOf(Date);
  });
});

describe('I17–I19 — refusals after a valid state', () => {
  it('I17: Cancel on Twitch lands CANCELLED, never reflects error_description, no exchange', async () => {
    const me = await h.member();
    const tw = stubTwitch(okStub('1234', 'canceller'));
    const at = await toTwitch(h.app, me.token);
    const description = 'The user denied you access <script>';
    const out = await land(
      h.app,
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
    expect(await twitchRowOf(h.app, me.id)).toBeNull();
  });

  it('an exchange failure lands FAILED and writes nothing', async () => {
    const me = await h.member();
    const tw = stubTwitch({
      exchange: { status: 500, json: { message: 'nope' } },
    });
    const out = await verifyFlow(h.app, me);
    expect(out.location).toBe(errorLanding(TWITCH_LINK_FAILED_MESSAGE));
    expect(tw.of('exchange')).toHaveLength(1);
    expect(await twitchRowOf(h.app, me.id)).toBeNull();
  });

  it('I18: a token minted for another app (foreign client_id) lands FAILED and writes nothing', async () => {
    const me = await h.member();
    const stub = okStub('1234', 'foreigner');
    stub.validate = {
      status: 200,
      json: validateBody('1234', 'foreigner', 'someone-elses-app'),
    };
    const tw = stubTwitch(stub);
    const out = await verifyFlow(h.app, me);
    expect(out.location).toBe(errorLanding(TWITCH_LINK_FAILED_MESSAGE));
    expect(await twitchRowOf(h.app, me.id)).toBeNull();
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
      const me = await h.member();
      const stub = okStub('1234', 'x');
      stub.validate = { status: 200, json: body };
      const tw = stubTwitch(stub);
      expect((await verifyFlow(h.app, me)).location).toBe(
        errorLanding(TWITCH_LINK_FAILED_MESSAGE),
      );
      expect(await twitchRowOf(h.app, me.id)).toBeNull();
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
      const me = await h.member();
      const tw = stubTwitch(okStub('1234', 'gone'));
      const at = await toTwitch(h.app, me.token);
      await h.app.db
        .update(schema.users)
        .set(status)
        .where(eq(schema.users.id, me.id));
      const out = await land(h.app, { code: 'c1', state: at.state }, at.cookie);
      expect(out.status).toBe(302);
      expect(out.linked).toBe('error');
      expect(out.location.endsWith('#streaming-links')).toBe(true);
      expect(out.location).toBe(expiredLanding());
      expect(tw.of('exchange')).toEqual([]);
      expect(await twitchRowOf(h.app, me.id)).toBeNull();
    },
  );

  it('a failed revoke still verifies (E14)', async () => {
    const me = await h.member();
    const stub = okStub('5150', 'revokefails');
    stub.revoke = { status: 400 };
    stubTwitch(stub);
    expect((await verifyFlow(h.app, me)).location).toBe(successLanding());
    expect(await twitchSummaryOf(h.app, me.id)).toMatchObject({
      twitchUserId: '5150',
      verified: true,
    });
  });
});

describe('I20 — re-verifying (E2, E3)', () => {
  const OLD = new Date('2026-11-01T10:00:00.000Z');

  it('a different Twitch account replaces the verification and resets announce_opt_in', async () => {
    const me = await h.member();
    await seedTwitchRow(h.app, me.id, {
      handle: 'oldchannel',
      twitchUserId: '1111',
      verifiedAt: OLD,
      announceOptIn: true,
    });
    stubTwitch(okStub('2222', 'NewChannel'));
    expect((await verifyFlow(h.app, me)).location).toBe(successLanding());
    expect(await twitchSummaryOf(h.app, me.id)).toEqual({
      handle: 'newchannel',
      twitchUserId: '2222',
      verified: true,
      announceOptIn: false,
    });
  });

  it('the same Twitch account keeps announce_opt_in, refreshes verified_at and the login', async () => {
    const me = await h.member();
    await seedTwitchRow(h.app, me.id, {
      handle: 'oldname',
      twitchUserId: '1234',
      verifiedAt: OLD,
      announceOptIn: true,
    });
    stubTwitch(okStub('1234', 'RenamedChan'));
    expect((await verifyFlow(h.app, me)).location).toBe(successLanding());
    const row = must(await twitchRowOf(h.app, me.id), 'row');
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

describe('I22 — a database failure on the verify write (ROK-2416)', () => {
  it('lands FAILED, writes nothing and logs only reason=write, never the error or Twitch data', async () => {
    const me = await h.member();
    const TW_ID = '665544332211';
    const LOGIN = 'BrokenWriteLogin';
    stubTwitch(okStub(TW_ID, LOGIN));
    const at = await toTwitch(h.app, me.token);
    const dbError = Object.assign(
      new Error(`Failed query: insert params: ${TW_ID},${LOGIN.toLowerCase()}`),
      { code: '57P01' },
    );
    const tx = jest.spyOn(h.app.db, 'transaction').mockRejectedValue(dbError);
    const logged = spyLogger();
    const out = await land(
      h.app,
      { code: 'tw-code-write', state: at.state },
      at.cookie,
    );
    expect(tx).toHaveBeenCalled();
    expect(out.status).toBe(302);
    expect(out.location).toBe(errorLanding(TWITCH_LINK_FAILED_MESSAGE));
    expect(await twitchRowOf(h.app, me.id)).toBeNull();
    const text = logged();
    expect(text).toContain('twitch-link refused reason=write');
    const forbidden = [
      dbError.message,
      '57P01',
      ACCESS_TOKEN,
      at.state,
      TW_ID,
      LOGIN,
      LOGIN.toLowerCase(),
    ];
    for (const secret of forbidden) expect(text).not.toContain(secret);
  });
});
