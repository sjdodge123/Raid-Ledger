/**
 * ROK-2432 — the bind job runner: state machine, 409 while running,
 * failure mapping, 15-min eviction, and the detached promise (P2-1).
 * The service is a fake whose slow half is held until the test settles it.
 */
import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type {
  HubForumDiscordBindStep,
  HubForumDiscordStatus,
} from '@raid-ledger/contract';
import type { GuildActor } from '../../guild-access.service';
import {
  BIND_JOB_TTL_MS,
  HubForumDiscordBindJobs,
  type BindRunner,
} from './hub-forum-discord-bind-jobs';
import { forumDiscordError, missingPerms } from './hub-forum-discord.helpers';
import type { PreparedBind } from './hub-forum-discord.service';
import { WebhookCreateTimeoutError } from './hub-forum-discord-webhook.create';

const actor: GuildActor = { id: 1, role: 'admin' };
const HUB = 101;
const BODY = { mode: 'create', ack: true };
const PREPARED: PreparedBind = {
  input: { mode: 'create', ack: true },
  discordGuildId: '999',
};
const STATUS: HubForumDiscordStatus = { binding: null };

const flush = () => new Promise<void>((r) => setImmediate(r));

jest.mock('@sentry/nestjs', () => ({
  ...jest.requireActual<object>('@sentry/nestjs'),
  captureException: jest.fn(),
}));
const captureException = jest.mocked(Sentry.captureException);

/** A fake service: `bindPrepared` waits for `resolve`/`reject`. */
class Held implements BindRunner {
  calls = 0;
  step: (s: HubForumDiscordBindStep) => void = () => undefined;
  resolve: (s: HubForumDiscordStatus) => void = () => undefined;
  reject: (e: unknown) => void = () => undefined;
  refuse: Error | null = null;

  precheck(): Promise<PreparedBind> {
    return this.refuse
      ? Promise.reject(this.refuse)
      : Promise.resolve(PREPARED);
  }

  bindPrepared(
    _a: GuildActor,
    _g: number,
    _p: PreparedBind,
    onStep?: (s: HubForumDiscordBindStep) => void,
  ): Promise<HubForumDiscordStatus> {
    this.calls += 1;
    if (onStep) this.step = onStep;
    return new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
  }
}

let held: Held;
let jobs: HubForumDiscordBindJobs;

beforeEach(() => {
  captureException.mockClear();
  held = new Held();
  jobs = new HubForumDiscordBindJobs(held);
});

afterEach(() => jest.restoreAllMocks());

describe('HubForumDiscordBindJobs — lifecycle (ROK-2432)', () => {
  it('answers running/queued at once, advances the step, ends done with the status', async () => {
    const started = await jobs.start(actor, HUB, BODY);
    expect(started).toMatchObject({
      state: 'running',
      step: 'queued',
      finishedAt: null,
    });
    held.step('webhook');
    expect(jobs.get(HUB)).toMatchObject({ state: 'running', step: 'webhook' });
    held.resolve(STATUS);
    await jobs.settled(HUB);
    expect(jobs.get(HUB)).toMatchObject({
      state: 'done',
      step: null,
      result: STATUS,
      error: null,
    });
    expect(jobs.get(HUB).finishedAt).not.toBeNull();
  });

  it('is idle for a hub with no job (a fresh process = an API restart)', () => {
    expect(jobs.get(HUB)).toEqual({
      state: 'idle',
      step: null,
      startedAt: null,
      finishedAt: null,
      error: null,
      result: null,
    });
  });

  it('a sync refusal throws before any job exists', async () => {
    held.refuse = forumDiscordError(
      409,
      'FORUM_DISCORD_ALREADY_BOUND',
      'bound',
    );
    await expect(jobs.start(actor, HUB, BODY)).rejects.toBe(held.refuse);
    expect(jobs.get(HUB).state).toBe('idle');
    expect(held.calls).toBe(0);
  });
});

describe('HubForumDiscordBindJobs — 409 while running (A5, A9)', () => {
  it('a second POST or PUT is 409 FORUM_DISCORD_BIND_RUNNING with the job; nothing new starts', async () => {
    await jobs.start(actor, HUB, BODY);
    const conflict = {
      response: {
        code: 'FORUM_DISCORD_BIND_RUNNING',
        job: { state: 'running' },
      },
    };
    await expect(jobs.start(actor, HUB, BODY)).rejects.toMatchObject(conflict);
    await expect(jobs.run(actor, HUB, BODY)).rejects.toMatchObject(conflict);
    expect(held.calls).toBe(1);
  });

  it('assertNotRunning (DELETE) throws only while running; drop keeps a running job', async () => {
    await jobs.start(actor, HUB, BODY);
    expect(() => jobs.assertNotRunning(HUB)).toThrow(
      'Sync is already being turned on',
    );
    jobs.drop(HUB);
    expect(jobs.get(HUB).state).toBe('running');
    held.resolve(STATUS);
    await jobs.settled(HUB);
    expect(() => jobs.assertNotRunning(HUB)).not.toThrow();
    jobs.drop(HUB);
    expect(jobs.get(HUB).state).toBe('idle');
  });

  it('a retry after failed is allowed and replaces the failed job', async () => {
    await jobs.start(actor, HUB, BODY);
    held.reject(new Error('boom'));
    await jobs.settled(HUB);
    expect(jobs.get(HUB).state).toBe('failed');
    await expect(jobs.start(actor, HUB, BODY)).resolves.toMatchObject({
      state: 'running',
      error: null,
    });
    expect(held.calls).toBe(2);
  });
});

describe('HubForumDiscordBindJobs — failures (P2-1, AC3, AC4, AC14)', () => {
  const failWith = async (err: unknown) => {
    await jobs.start(actor, HUB, BODY);
    held.reject(err);
    await jobs.settled(HUB);
    return jobs.get(HUB);
  };

  it('maps a webhook timeout to FORUM_DISCORD_WEBHOOK_TIMEOUT', async () => {
    expect(await failWith(new WebhookCreateTimeoutError())).toMatchObject({
      state: 'failed',
      step: null,
      result: null,
      error: { code: 'FORUM_DISCORD_WEBHOOK_TIMEOUT' },
    });
  });

  it('keeps the PUT code and the missing permissions', async () => {
    const job = await failWith(missingPerms(['Manage Webhooks']));
    expect(job.error).toEqual({
      code: 'FORUM_DISCORD_MISSING_PERMS',
      message: 'The bot is missing: Manage Webhooks.',
      missing: ['Manage Webhooks'],
    });
  });

  it('hides a non-HTTP error behind INTERNAL', async () => {
    const job = await failWith(new Error('pg: relation "x" does not exist'));
    expect(job.error).toEqual({
      code: 'INTERNAL',
      message: 'Something went wrong turning on sync. Try again.',
    });
  });
});

describe('HubForumDiscordBindJobs — the detached promise (P2-1, AC14)', () => {
  it('a POST-only failure raises no unhandledRejection', async () => {
    // The observer on the detached promise is the ONLY emitter of this
    // line: without it the warn never fires (Jest's sandboxed `process`
    // may hide the unhandledRejection, so the listener is belt-and-braces).
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const seen: unknown[] = [];
    const listener = (reason: unknown) => seen.push(reason);
    process.on('unhandledRejection', listener);
    try {
      await jobs.start(actor, HUB, BODY);
      held.reject(new WebhookCreateTimeoutError());
      await flush();
      await flush();
    } finally {
      process.off('unhandledRejection', listener);
    }
    expect(warn).toHaveBeenCalledWith(
      'bind hub 101 failed: FORUM_DISCORD_WEBHOOK_TIMEOUT',
    );
    expect(seen).toEqual([]);
    expect(jobs.get(HUB)).toMatchObject({
      state: 'failed',
      error: { code: 'FORUM_DISCORD_WEBHOOK_TIMEOUT' },
    });
    expect(captureException).not.toHaveBeenCalled();
  });
});

describe('HubForumDiscordBindJobs — Sentry for unexpected failures (Codex P2)', () => {
  it('a POST-only unexpected failure logs its stack and reaches Sentry', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const original = new Error('db connection reset');
    await jobs.start(actor, HUB, BODY);
    held.reject(original);
    await flush();
    await flush();
    expect(captureException).toHaveBeenCalledWith(original, {
      tags: { hubForumBind: 'detached' },
    });
    expect(error).toHaveBeenCalledWith(
      'bind hub 101 failed unexpectedly',
      expect.stringContaining('db connection reset'),
    );
    expect(jobs.get(HUB)).toMatchObject({ error: { code: 'INTERNAL' } });
  });

  it('a POST-only 4xx refusal stays out of Sentry', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await jobs.start(actor, HUB, BODY);
    held.reject(forumDiscordError(422, 'FORUM_DISCORD_NOT_A_FORUM', 'no'));
    await flush();
    await flush();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('the deprecated PUT still rejects with the original HttpException', async () => {
    const original = forumDiscordError(422, 'FORUM_DISCORD_NOT_A_FORUM', 'no');
    const put = jobs.run(actor, HUB, BODY);
    await flush();
    held.reject(original);
    await expect(put).rejects.toBe(original);
  });

  it('the PUT leaves an unexpected failure to the exception filter (no double report)', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const original = new Error('db connection reset');
    const put = jobs.run(actor, HUB, BODY);
    await flush();
    held.reject(original);
    await expect(put).rejects.toBe(original);
    await flush();
    expect(captureException).not.toHaveBeenCalled();
  });
});

describe('HubForumDiscordBindJobs — eviction (A3, AC8)', () => {
  it('a terminal job reads back for 15 min, then idle', async () => {
    const t0 = Date.now();
    const now = jest.spyOn(Date, 'now').mockReturnValue(t0);
    await jobs.start(actor, HUB, BODY);
    held.resolve(STATUS);
    await jobs.settled(HUB);
    now.mockReturnValue(t0 + BIND_JOB_TTL_MS - 1);
    expect(jobs.get(HUB).state).toBe('done');
    now.mockReturnValue(t0 + BIND_JOB_TTL_MS + 1);
    expect(jobs.get(HUB).state).toBe('idle');
  });
});
