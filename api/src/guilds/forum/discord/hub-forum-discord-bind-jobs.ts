import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import {
  HUB_FORUM_DISCORD_BIND_RUNNING as RUNNING_CODE,
  HUB_FORUM_DISCORD_WEBHOOK_TIMEOUT as TIMEOUT_CODE,
  type HubForumDiscordBindError,
  type HubForumDiscordBindJob,
  type HubForumDiscordStatus,
} from '@raid-ledger/contract';
import { errorStack } from '../../../common/error-format.helpers';
import type { GuildActor } from '../../guild-access.service';
import { forumDiscordError } from './hub-forum-discord.helpers';
import {
  HubForumDiscordService,
  type PreparedBind,
} from './hub-forum-discord.service';
import { WebhookCreateTimeoutError } from './hub-forum-discord-webhook.create';

/** A terminal job reads back this long, then GET answers `idle` (A3). */
export const BIND_JOB_TTL_MS = 15 * 60_000;
export const BIND_RUNNING_MESSAGE =
  'Sync is already being turned on for this hub.';
const INTERNAL_MESSAGE = 'Something went wrong turning on sync. Try again.';

/** The two halves of the service's bind that the runner drives. */
export type BindRunner = Pick<
  HubForumDiscordService,
  'precheck' | 'bindPrepared'
>;

interface Entry {
  job: HubForumDiscordBindJob;
  /** Rejects with the original error: the deprecated PUT rethrows it. */
  done: Promise<HubForumDiscordStatus>;
}

export function idleBindJob(): HubForumDiscordBindJob {
  const none = { step: null, startedAt: null, finishedAt: null };
  return { state: 'idle', ...none, error: null, result: null };
}

/** A failure as the job reports it: the code the synchronous PUT answers. */
export function bindJobError(err: unknown): HubForumDiscordBindError {
  if (err instanceof WebhookCreateTimeoutError)
    return { code: TIMEOUT_CODE, message: err.message };
  if (!(err instanceof HttpException))
    return { code: 'INTERNAL', message: INTERNAL_MESSAGE };
  const body = err.getResponse();
  const obj = typeof body === 'object' ? body : {};
  const code =
    'code' in obj && typeof obj.code === 'string' ? obj.code : 'INTERNAL';
  if (!('missing' in obj) || !Array.isArray(obj.missing))
    return { code, message: err.message };
  const missing = obj.missing.filter((m): m is string => typeof m === 'string');
  return { code, message: err.message, missing };
}

/** A refusal the job reports in plain words (a 4xx or the webhook timeout), not a bug. */
function isExpectedFailure(err: unknown): boolean {
  if (err instanceof WebhookCreateTimeoutError) return true;
  return err instanceof HttpException && err.getStatus() < 500;
}

function settle(
  job: HubForumDiscordBindJob,
  patch: Pick<HubForumDiscordBindJob, 'state'> &
    Partial<Pick<HubForumDiscordBindJob, 'error' | 'result'>>,
): void {
  const finishedAt = new Date(Date.now()).toISOString();
  Object.assign(job, { step: null, finishedAt }, patch);
}

/**
 * ROK-2432 — the hub forum bind as an in-memory job per hub (the ROK-1941
 * backfill idiom). `POST …/bind` answers 202 at once; `GET …/bind` reads
 * progress; the deprecated `PUT` runs the same job and awaits it. In-memory
 * on purpose: the bind's critical section already relies on the in-process
 * `HubForumBindLock`, so an API restart forgets the job (GET → `idle`).
 */
@Injectable()
export class HubForumDiscordBindJobs {
  private readonly logger = new Logger(HubForumDiscordBindJobs.name);
  private readonly jobs = new Map<number, Entry>();

  constructor(
    @Inject(HubForumDiscordService) private readonly service: BindRunner,
  ) {}

  /** `GET bind` — the hub's running or last job; `idle` when none. */
  get(guildId: number): HubForumDiscordBindJob {
    this.sweep();
    const job = this.jobs.get(guildId)?.job;
    return job ? { ...job } : idleBindJob();
  }

  /** `POST bind` — sync refusals throw; else the running job (202). */
  async start(
    actor: GuildActor,
    guildId: number,
    body: unknown,
  ): Promise<HubForumDiscordBindJob> {
    return { ...(await this.begin(actor, guildId, body, true)).job };
  }

  /** Deprecated `PUT` — the same job, awaited; rejects with its error. */
  async run(
    actor: GuildActor,
    guildId: number,
    body: unknown,
  ): Promise<HubForumDiscordStatus> {
    return (await this.begin(actor, guildId, body, false)).done;
  }

  /** 409 `FORUM_DISCORD_BIND_RUNNING` + the job while one runs (A5, A9). */
  assertNotRunning(guildId: number): void {
    const job = this.jobs.get(guildId)?.job;
    if (job?.state !== 'running') return;
    throw forumDiscordError(409, RUNNING_CODE, BIND_RUNNING_MESSAGE, {
      job: { ...job },
    });
  }

  /** Unbind forgets the hub's terminal job (never a running one). */
  drop(guildId: number): void {
    if (this.jobs.get(guildId)?.job.state === 'running') return;
    this.jobs.delete(guildId);
  }

  /** Resolves once the hub's job has settled, either way (specs). */
  async settled(guildId: number): Promise<void> {
    await this.jobs.get(guildId)?.done.catch(() => undefined);
  }

  /** `detached`: a POST, whose failure no request ever sees (vs the awaited PUT). */
  private async begin(
    actor: GuildActor,
    guildId: number,
    body: unknown,
    detached: boolean,
  ): Promise<Entry> {
    this.sweep();
    this.assertNotRunning(guildId);
    const prepared = await this.service.precheck(guildId, body);
    this.assertNotRunning(guildId); // a racing request started one meanwhile
    const job: HubForumDiscordBindJob = {
      ...idleBindJob(),
      state: 'running',
      step: 'queued',
      startedAt: new Date(Date.now()).toISOString(),
    };
    const done = this.execute(job, actor, guildId, prepared);
    // P2-1: a POST never awaits `done`; observe it so a failure cannot
    // become an unhandledRejection. The map keeps the ORIGINAL promise.
    done.catch((err: unknown) => this.onFailed(guildId, job, err, detached));
    const entry = { job, done };
    this.jobs.set(guildId, entry);
    return entry;
  }

  private async execute(
    job: HubForumDiscordBindJob,
    actor: GuildActor,
    guildId: number,
    prepared: PreparedBind,
  ): Promise<HubForumDiscordStatus> {
    try {
      const result = await this.service.bindPrepared(
        actor,
        guildId,
        prepared,
        (step) => (job.step = step),
      );
      settle(job, { state: 'done', result });
      return result;
    } catch (err) {
      settle(job, { state: 'failed', error: bindJobError(err) });
      throw err;
    }
  }

  /**
   * Logs every failure by its code. An unexpected one (not a refusal) is also
   * logged with its stack and sent to Sentry — but only for a POST: the PUT
   * rethrows it to the request, where the exception filter reports it.
   */
  private onFailed(
    guildId: number,
    job: HubForumDiscordBindJob,
    err: unknown,
    detached: boolean,
  ): void {
    this.logger.warn(`bind hub ${guildId} failed: ${job.error?.code}`);
    if (!detached || isExpectedFailure(err)) return;
    this.logger.error(
      `bind hub ${guildId} failed unexpectedly`,
      errorStack(err),
    );
    Sentry.captureException(err, { tags: { hubForumBind: 'detached' } });
  }

  /** Lazy TTL: terminal jobs older than 15 min read back as `idle`. */
  private sweep(): void {
    const cutoff = Date.now() - BIND_JOB_TTL_MS;
    for (const [id, { job }] of this.jobs) {
      if (job.finishedAt !== null && Date.parse(job.finishedAt) < cutoff)
        this.jobs.delete(id);
    }
  }
}
