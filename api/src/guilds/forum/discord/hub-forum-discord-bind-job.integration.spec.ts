/**
 * ROK-2432 S2 — the hub forum bind as a job, against a real database:
 * `POST …/forum-discord/bind` answers 202 at once, `GET …/bind` reports the
 * step and then the result (AC1/2), a second bind while one runs is 409
 * `FORUM_DISCORD_BIND_RUNNING` carrying the job (AC5), Officers and members
 * are refused (AC7), a webhook timeout fails the job and discards the forum
 * it created while the API keeps serving (AC3/14), DELETE waits out a
 * running bind (AC15), and the deprecated PUT still answers 200 (AC9).
 *
 * Discord is the in-memory fake behind `HubForumDiscordGateway`; the slow
 * step is held by replacing ONE `ensureWebhook` call with a promise the test
 * releases. Every hold is released in `afterEach` (the per-Discord-guild bind
 * lock would otherwise block every later bind in this worker). Waiting is on
 * the job itself (`HubForumDiscordBindJobs.settled`), never a timer.
 */
import {
  HUB_FORUM_DISCORD_BIND_RUNNING as RUNNING,
  HUB_FORUM_DISCORD_WEBHOOK_TIMEOUT as TIMEOUT,
  type HubForumDiscordBindConflict,
  type HubForumDiscordBindJob,
  type HubForumDiscordStatus,
} from '@raid-ledger/contract';
import { eq } from 'drizzle-orm';
import { nonEmpty } from '../../../common/testing/narrow';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import * as schema from '../../../drizzle/schema';
import {
  bootPostsApp,
  newHub,
  type PostsCtx,
  type Who,
} from '../../posts/hub-posts.test-fixtures';
import {
  stubForumGateway,
  type FakeDiscord,
} from './hub-forum-discord.test-fixtures';
import { HubForumDiscordBindJobs } from './hub-forum-discord-bind-jobs';
import { HubForumDiscordGateway } from './hub-forum-discord.gateway';
import { WebhookCreateTimeoutError } from './hub-forum-discord-webhook.create';

let ctx: PostsCtx;
let adminToken: string;
let fake: FakeDiscord;
/** Gates of held webhook calls still closed; `afterEach` opens them all. */
let openGates: Array<() => void> = [];
/** Hubs that started a job in this test; `afterEach` waits them out. */
let touched: number[] = [];

beforeAll(async () => {
  ctx = await bootPostsApp('hfdjob');
  const [u] = nonEmpty(
    await ctx.testApp.db
      .insert(schema.users)
      .values({
        discordId: 'local:hfdjob-admin@forum.test',
        username: 'hfdjob-admin',
        role: 'admin',
      })
      .returning(),
    'admin',
  );
  adminToken = await signTestAccessToken(ctx.testApp, {
    sub: u.id,
    username: u.username,
    role: 'admin',
  });
});

beforeEach(() => {
  fake = stubForumGateway(ctx.testApp);
  openGates = [];
  touched = [];
});

afterEach(async () => {
  for (const open of openGates) open();
  for (const g of touched) await jobs().settled(g);
  jest.restoreAllMocks();
});

type Actor = Who | 'admin';
type Method = 'get' | 'post' | 'put' | 'delete';
const route = (g: number) => `/guilds/${g}/forum-discord`;
const bindRoute = (g: number) => `${route(g)}/bind`;
const CREATE = { mode: 'create', ack: true } as const;
const jobs = () => ctx.testApp.app.get(HubForumDiscordBindJobs);

function as(who: Actor, method: Method, path: string, body?: object) {
  const token = who === 'admin' ? adminToken : ctx.tokens[who];
  const req = ctx.testApp.request[method](path).set(
    'Authorization',
    `Bearer ${token}`,
  );
  return body === undefined ? req : req.send(body);
}

/** A fresh hub this test may start a bind on (waited out after the test). */
async function hub(): Promise<number> {
  const g = await newHub(ctx);
  touched.push(g);
  return g;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/**
 * The next `ensureWebhook` call waits until `release()`. `reached` resolves
 * with the forum's channel id once the bind is inside that call (so the job
 * is at `step: 'webhook'`, holding the per-Discord-guild lock).
 */
function holdWebhook(): { reached: Promise<string>; release: () => void } {
  const reached = deferred<string>();
  const gate = deferred<undefined>();
  const release = () => gate.resolve(undefined);
  openGates.push(release);
  fake.spies.ensureWebhook.mockImplementationOnce(async (ch, existing) => {
    reached.resolve(ch);
    await gate.promise;
    return existing ?? `9${ch.slice(1)}`;
  });
  return { reached: reached.promise, release };
}

/**
 * Wait until the held bind is inside `ensureWebhook`; a bind that ends
 * before it (a refusal) fails at once with its job, never a hung test.
 */
async function reachWebhook(
  g: number,
  hold: { reached: Promise<string> },
): Promise<string> {
  const ended = jobs()
    .settled(g)
    .then(() => null);
  const channelId = await Promise.race([hold.reached, ended]);
  if (channelId === null)
    throw new Error(
      `bind of hub ${g} ended before the webhook step: ${JSON.stringify(jobs().get(g))}`,
    );
  return channelId;
}

async function readJob(g: number): Promise<HubForumDiscordBindJob> {
  const res = await as('admin', 'get', bindRoute(g));
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('private, no-store');
  return res.body as HubForumDiscordBindJob;
}

/** Poll `GET bind` until the job leaves `running` (bounded, no timers). */
async function pollJob(g: number): Promise<HubForumDiscordBindJob> {
  for (let i = 0; i < 20; i += 1) {
    const job = await readJob(g);
    if (job.state !== 'running') return job;
    await jobs().settled(g); // wait on the job itself, never a sleep
  }
  throw new Error(`bind job of hub ${g} still running after 20 polls`);
}

async function startBind(g: number): Promise<HubForumDiscordBindJob> {
  const res = await as('admin', 'post', bindRoute(g), CREATE);
  expect(res.status).toBe(202);
  return res.body as HubForumDiscordBindJob;
}

async function statusOf(g: number): Promise<HubForumDiscordStatus> {
  const res = await as('admin', 'get', route(g));
  expect(res.status).toBe(200);
  return res.body as HubForumDiscordStatus;
}

async function bindingRow(g: number) {
  const [row] = await ctx.testApp.db
    .select()
    .from(schema.hubForumDiscordBindings)
    .where(eq(schema.hubForumDiscordBindings.guildId, g));
  return row ?? null;
}

async function forumRow(channelId: string) {
  const [row] = await ctx.testApp.db
    .select()
    .from(schema.hubForumDiscordForums)
    .where(eq(schema.hubForumDiscordForums.channelId, channelId));
  return row ?? null;
}

/** The 409 a running bind answers; asserts its code and carried job. */
function expectRunningConflict(res: { status: number; body: unknown }) {
  expect(res.status).toBe(409);
  const body = res.body as HubForumDiscordBindConflict;
  expect(body.code).toBe(RUNNING);
  expect(body.job).toMatchObject({ state: 'running', step: 'webhook' });
  expect(body.job.finishedAt).toBeNull();
}

describe('ROK-2432 bind job — POST 202, GET progress (AC1, AC2)', () => {
  it('answers 202 while Discord is held, reports the step, then done with the binding', async () => {
    const g = await hub();
    const hold = holdWebhook();
    const started = await startBind(g);
    expect(started).toMatchObject({ state: 'running', error: null });
    expect(started.result).toBeNull();
    expect(started.finishedAt).toBeNull();
    expect(typeof started.startedAt).toBe('string');
    expect(['queued', 'forum']).toContain(started.step);

    const channelId = await reachWebhook(g, hold);
    expect(await readJob(g)).toMatchObject({
      state: 'running',
      step: 'webhook',
    });
    expect(await bindingRow(g)).toBeNull();

    hold.release();
    const done = await pollJob(g);
    expect(done).toMatchObject({ state: 'done', step: null, error: null });
    expect(typeof done.finishedAt).toBe('string');
    const status = await statusOf(g);
    expect(status.binding?.channelId).toBe(channelId);
    expect(done.result?.binding).toEqual(status.binding);
  });

  it('a hub with no job since boot reads back idle', async () => {
    const g = await hub();
    expect(await readJob(g)).toEqual({
      state: 'idle',
      step: null,
      startedAt: null,
      finishedAt: null,
      error: null,
      result: null,
    });
  });

  it('a synchronous refusal (no ack) is 400 and starts no job (AC4)', async () => {
    const g = await hub();
    const res = await as('admin', 'post', bindRoute(g), { mode: 'create' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'FORUM_DISCORD_ACK_REQUIRED' });
    expect((await readJob(g)).state).toBe('idle');
    expect(fake.spies.createForum).not.toHaveBeenCalled();
  });
});

describe('ROK-2432 bind job — one bind at a time per hub (AC5)', () => {
  it('a second POST and a PUT while running are 409 BIND_RUNNING with the job; one forum', async () => {
    const g = await hub();
    const hold = holdWebhook();
    await startBind(g);
    await reachWebhook(g, hold);

    expectRunningConflict(await as('admin', 'post', bindRoute(g), CREATE));
    expectRunningConflict(await as('admin', 'put', route(g), CREATE));

    hold.release();
    expect((await pollJob(g)).state).toBe('done');
    expect(fake.spies.createForum).toHaveBeenCalledTimes(1);
    expect(fake.spies.ensureWebhook).toHaveBeenCalledTimes(1);
    expect(fake.forums.size).toBe(1);
  });
});

describe('ROK-2432 bind job — permissions (AC7)', () => {
  it('an Officer, a plain member and an outsider get 403 on POST and GET bind', async () => {
    const g = await hub();
    for (const who of ['officerA', 'plain', 'outsider'] as const) {
      const post = await as(who, 'post', bindRoute(g), CREATE);
      expect({ who, status: post.status }).toEqual({ who, status: 403 });
      const get = await as(who, 'get', bindRoute(g));
      expect({ who, status: get.status }).toEqual({ who, status: 403 });
    }
    expect(fake.spies.createForum).not.toHaveBeenCalled();
    expect((await readJob(g)).state).toBe('idle');
  });
});

describe('ROK-2432 bind job — webhook timeout via POST only (AC3, AC14)', () => {
  it('fails FORUM_DISCORD_WEBHOOK_TIMEOUT, discards the new forum, and the API keeps serving', async () => {
    const gw = ctx.testApp.app.get(HubForumDiscordGateway);
    const discard = jest
      .spyOn(gw, 'discardCreatedForum')
      .mockImplementation((ch) => {
        fake.forums.delete(ch);
        return Promise.resolve(true);
      });
    const created: string[] = [];
    fake.spies.ensureWebhook.mockImplementationOnce((ch) => {
      created.push(ch);
      return Promise.reject(new WebhookCreateTimeoutError());
    });
    const g = await hub();
    await startBind(g);

    const failed = await pollJob(g);
    expect(failed).toMatchObject({ state: 'failed', step: null, result: null });
    expect(failed.error?.code).toBe(TIMEOUT);
    const [channelId] = nonEmpty(created, 'created forum');
    expect(discard).toHaveBeenCalledWith(channelId);
    expect(await forumRow(channelId)).toBeNull();
    expect(fake.forums.has(channelId)).toBe(false);
    expect(await bindingRow(g)).toBeNull();

    // Nobody awaited the job: the API still answers, and a retry binds.
    expect((await statusOf(g)).binding).toBeNull();
    expect((await readJob(g)).error?.code).toBe(TIMEOUT);
    await startBind(g);
    expect((await pollJob(g)).state).toBe('done');
    expect(await bindingRow(g)).not.toBeNull();
  });
});

describe('ROK-2432 bind job — DELETE waits out a running bind (AC15)', () => {
  it('DELETE is 409 with the job while held, deletes nothing; after done it unbinds (204)', async () => {
    const g = await hub();
    const hold = holdWebhook();
    await startBind(g);
    const channelId = await reachWebhook(g, hold);

    expectRunningConflict(await as('admin', 'delete', route(g)));
    expectRunningConflict(
      await as('admin', 'delete', `${route(g)}?deleteForum=true`),
    );
    expect(fake.spies.deleteForum).not.toHaveBeenCalled();
    expect(fake.forums.has(channelId)).toBe(true);
    expect(await forumRow(channelId)).not.toBeNull();

    hold.release();
    expect((await pollJob(g)).state).toBe('done');
    expect((await bindingRow(g))?.guildId).toBe(g);
    expect((await statusOf(g)).binding?.channelId).toBe(channelId);

    expect((await as('admin', 'delete', route(g))).status).toBe(204);
    expect(await bindingRow(g)).toBeNull();
    expect((await readJob(g)).state).toBe('idle'); // unbind drops the job (AC8)
  });
});

describe('ROK-2432 bind job — deprecated PUT (AC9)', () => {
  it('PUT still binds and answers 200 + the status, through the same job', async () => {
    const g = await hub();
    const res = await as('admin', 'put', route(g), CREATE);
    expect(res.status).toBe(200);
    const body = res.body as HubForumDiscordStatus;
    expect(typeof body.binding?.channelId).toBe('string');
    expect(body.binding).toEqual((await statusOf(g)).binding);
    const job = await readJob(g);
    expect(job.state).toBe('done');
    expect(job.result?.binding).toEqual(body.binding);
  });
});
