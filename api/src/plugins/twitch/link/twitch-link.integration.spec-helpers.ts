/**
 * ROK-2411 — fixtures for `twitch-link.integration.spec.ts`.
 *
 * TDD: written before the implementation. Only HTTP routes, the DB, the
 * ROK-2410 `TwitchAppTokenService` and the plugin registry are touched, so
 * this compiles before `twitch-http.ts` / the link service exist.
 *
 * Twitch is `jest.spyOn(global, 'fetch')`, routed on URL + form body:
 * - `POST /oauth2/token` with `grant_type=authorization_code` → the exchange,
 * - the same URL with anything else (ROK-2410's `client_credentials`) → a
 *   harmless app token,
 * - `GET /oauth2/validate` and `POST /oauth2/revoke`.
 */
import { eq } from 'drizzle-orm';
import type { Response as TestResponse } from 'supertest';
import type { TestApp } from '../../../common/testing/test-app';
import { nonEmpty } from '../../../common/testing/narrow';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import * as schema from '../../../drizzle/schema';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { TwitchAppTokenService } from '../live/twitch-app-token.service';

export const START = '/auth/twitch/link/start';
export const HOP = '/auth/twitch/link';
export const CALLBACK = '/auth/twitch/link/callback';
export const AVAILABLE = '/auth/twitch/link/available';
export const NONCE_COOKIE = 'rl_link_twitch';
export const STATE_COOKIE = 'rl_link_state_twitch';

export const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
export const VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate';
export const REVOKE_URL = 'https://id.twitch.tv/oauth2/revoke';
export const AUTHORIZE_HOST = 'id.twitch.tv';
export const AUTHORIZE_PATH = '/oauth2/authorize';

export const CLIENT_ID = 'rok2411-client-id';
export const CLIENT_SECRET = 'rok2411-client-secret';
export const ACCESS_TOKEN = 'tw-user-access-RK2411-9f8e7d6c5b4a';
export const REFRESH_TOKEN = 'tw-user-refresh-RK2411-1a2b3c4d5e6f';
/** Test app: CLIENT_URL = http://localhost:5173, Discord callback on :3000. */
export const CLIENT_URL = 'http://localhost:5173';
export const REDIRECT_URI = 'http://localhost:3000/auth/twitch/link/callback';
export const LANDING_PATH = '/profile/integrations';
export const LANDING_HASH = '#streaming-links';

/** Fail loudly on a missing value (strict TS: no `!` outside expect). */
export function must<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new Error(`missing ${label}`);
  }
  return value;
}

export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/** The exact landing URLs of the interface table. */
export const successLanding = (): string =>
  `${CLIENT_URL}${LANDING_PATH}?linked=success&provider=twitch${LANDING_HASH}`;
export const errorLanding = (message: string): string =>
  `${CLIENT_URL}${LANDING_PATH}?linked=error&provider=twitch&message=${encodeURIComponent(message)}${LANDING_HASH}`;

function rawCookies(res: TestResponse): string[] {
  const raw: unknown = res.headers['set-cookie'];
  if (typeof raw === 'string') return [raw];
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is string => typeof c === 'string');
}

/** `name → "name=value"` for every cookie the response SET (not cleared). */
export function setCookies(res: TestResponse): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of rawCookies(res)) {
    const pair = line.split(';')[0] ?? '';
    const eqAt = pair.indexOf('=');
    if (eqAt <= 0 || eqAt === pair.length - 1) continue;
    out.set(pair.slice(0, eqAt), pair);
  }
  return out;
}

// ─── Twitch fetch router ────────────────────────────────────────────────

export interface TwitchStub {
  exchange?: { status: number; json?: object };
  validate?: { status: number; json?: object };
  revoke?: { status: number };
  /** Runs before the validate reply (e.g. to delete the caller mid-flow). */
  onValidate?: () => Promise<void>;
}

export type TwitchCallKind = 'exchange' | 'appToken' | 'validate' | 'revoke';

export interface TwitchCall {
  kind: TwitchCallKind;
  url: string;
  method: string;
  form: Record<string, string>;
  authorization: string | null;
}

export interface TwitchFetch {
  spy: jest.SpyInstance;
  calls: TwitchCall[];
  of(kind: TwitchCallKind): TwitchCall[];
}

/** A validate body for a user token minted for our app. */
export function validateBody(
  userId: string,
  login: string,
  clientId = CLIENT_ID,
) {
  return {
    client_id: clientId,
    login,
    user_id: userId,
    scopes: [],
    expires_in: 5000,
  };
}

export function okStub(userId: string, login: string): TwitchStub {
  return {
    exchange: {
      status: 200,
      json: {
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
        expires_in: 14000,
        scope: [],
        token_type: 'bearer',
      },
    },
    validate: { status: 200, json: validateBody(userId, login) },
    revoke: { status: 200 },
  };
}

function hrefOf(input: string | URL | Request): string {
  if (input instanceof Request) return input.url;
  return input instanceof URL ? input.href : input;
}

function formOf(body: unknown): Record<string, string> {
  if (body instanceof URLSearchParams) return Object.fromEntries(body);
  if (typeof body === 'string')
    return Object.fromEntries(new URLSearchParams(body));
  return {};
}

function classify(
  href: string,
  form: Record<string, string>,
): TwitchCallKind | null {
  const path = href.split('?')[0];
  if (path === TOKEN_URL) {
    const urlGrant = new URL(href).searchParams.get('grant_type');
    const grant = form.grant_type ?? urlGrant;
    return grant === 'authorization_code' ? 'exchange' : 'appToken';
  }
  if (path === VALIDATE_URL) return 'validate';
  if (path === REVOKE_URL) return 'revoke';
  return null;
}

function reply(status: number, json?: object): Response {
  return json === undefined
    ? new Response(null, { status })
    : Response.json(json, { status });
}

function answer(kind: TwitchCallKind, stub: TwitchStub): Response {
  if (kind === 'appToken') {
    return reply(200, {
      access_token: 'app-token',
      expires_in: 3600,
      token_type: 'bearer',
    });
  }
  if (kind === 'exchange')
    return reply(stub.exchange?.status ?? 500, stub.exchange?.json);
  if (kind === 'validate')
    return reply(stub.validate?.status ?? 401, stub.validate?.json);
  return reply(stub.revoke?.status ?? 200);
}

/** Install the router; every call is recorded with its form and auth header. */
export function stubTwitch(stub: TwitchStub): TwitchFetch {
  const calls: TwitchCall[] = [];
  const spy = jest
    .spyOn(global, 'fetch')
    .mockImplementation((input: string | URL | Request, init?: RequestInit) => {
      const href = hrefOf(input);
      const form = formOf(init?.body);
      const kind = classify(href, form);
      if (!kind) return Promise.resolve(Response.json({ data: [] }));
      calls.push({
        kind,
        url: href,
        method: (init?.method ?? 'GET').toUpperCase(),
        form,
        authorization: new Headers(init?.headers).get('authorization'),
      });
      if (kind === 'validate' && stub.onValidate) {
        return stub.onValidate().then(() => answer(kind, stub));
      }
      return Promise.resolve(answer(kind, stub));
    });
  return { spy, calls, of: (kind) => calls.filter((c) => c.kind === kind) };
}

// ─── App state ──────────────────────────────────────────────────────────

/** Pin the credential state whatever the env carries (ROK-2410 pattern). */
export function setCredentials(testApp: TestApp, present: boolean): void {
  jest
    .spyOn(testApp.app.get(TwitchAppTokenService), 'resolveCredentials')
    .mockResolvedValue(
      present ? { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET } : null,
    );
}

export async function setPluginActive(
  testApp: TestApp,
  on: boolean,
): Promise<void> {
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('twitch');
  if (on) await registry.activate('twitch');
  else await registry.deactivate('twitch');
}

export interface Member {
  id: number;
  token: string;
}

export async function makeMember(
  testApp: TestApp,
  name: string,
): Promise<Member> {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `local:${name}`, username: name, role: 'member' })
      .returning({ id: schema.users.id }),
    `user ${name}`,
  );
  return {
    id: u.id,
    token: await signTestAccessToken(testApp, { sub: u.id, username: name }),
  };
}

export interface TwitchRowSeed {
  handle: string;
  twitchUserId?: string | null;
  verifiedAt?: Date | null;
  announceOptIn?: boolean;
}

export async function seedTwitchRow(
  testApp: TestApp,
  userId: number,
  row: TwitchRowSeed,
): Promise<void> {
  await testApp.db
    .insert(schema.userStreamLinks)
    .values({ userId, platform: 'twitch', ...row });
}

export async function twitchRowOf(testApp: TestApp, userId: number) {
  const rows = await testApp.db
    .select()
    .from(schema.userStreamLinks)
    .where(eq(schema.userStreamLinks.userId, userId));
  return rows.find((r) => r.platform === 'twitch') ?? null;
}

/** The stored Twitch row as plain values (null when there is none). */
export async function twitchSummaryOf(testApp: TestApp, userId: number) {
  const row = await twitchRowOf(testApp, userId);
  if (!row) return null;
  return {
    handle: row.handle,
    twitchUserId: row.twitchUserId,
    verified: row.verifiedAt !== null,
    announceOptIn: row.announceOptIn,
  };
}

// ─── start → hop → callback driver ──────────────────────────────────────

export interface Started {
  nonce: string;
  expiresIn: number;
  cookie: string;
}

export async function startLink(
  testApp: TestApp,
  token: string,
): Promise<Started> {
  const res = await testApp.request.post(START).set(auth(token)).send({});
  expect(res.status).toBe(200);
  const body = res.body as { nonce: string; expiresIn: number };
  return {
    nonce: body.nonce,
    expiresIn: body.expiresIn,
    cookie: must(setCookies(res).get(NONCE_COOKIE), 'rl_link_twitch cookie'),
  };
}

export function hop(testApp: TestApp, nonce: string, cookie?: string) {
  const req = testApp.request.get(HOP).query({ nonce });
  return cookie ? req.set('Cookie', cookie) : req;
}

export interface AtTwitch {
  url: URL;
  location: string;
  state: string;
  cookie: string;
}

/** start → hop: the Twitch authorize URL, its state and the state cookie. */
export async function toTwitch(
  testApp: TestApp,
  token: string,
): Promise<AtTwitch> {
  const started = await startLink(testApp, token);
  const res = await hop(testApp, started.nonce, started.cookie);
  expect(res.status).toBe(302);
  const location = String(res.headers.location);
  const url = new URL(location);
  expect(`${url.host}${url.pathname}`).toBe(
    `${AUTHORIZE_HOST}${AUTHORIZE_PATH}`,
  );
  return {
    url,
    location,
    state: must(url.searchParams.get('state'), 'state param'),
    cookie: must(
      setCookies(res).get(STATE_COOKIE),
      'rl_link_state_twitch cookie',
    ),
  };
}

export interface Landed {
  status: number;
  location: string;
  linked: string | null;
  message: string | null;
}

/** Hit the callback (optional Cookie header) and read where it lands. */
export async function land(
  testApp: TestApp,
  query: Record<string, string>,
  cookie?: string,
): Promise<Landed> {
  const req = testApp.request.get(CALLBACK).query(query);
  const res = await (cookie ? req.set('Cookie', cookie) : req);
  const location = String(res.headers.location ?? '');
  const parsed = location ? new URL(location) : null;
  return {
    status: res.status,
    location,
    linked: parsed?.searchParams.get('linked') ?? null,
    message: parsed?.searchParams.get('message') ?? null,
  };
}

/** The whole round trip for `user` with code `code`. */
export async function verifyFlow(
  testApp: TestApp,
  user: Member,
  code = 'tw-code-1',
): Promise<Landed> {
  const at = await toTwitch(testApp, user.token);
  return land(testApp, { code, scope: '', state: at.state }, at.cookie);
}
