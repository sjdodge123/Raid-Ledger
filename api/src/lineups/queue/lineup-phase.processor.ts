/**
 * BullMQ processor for lineup phase transitions (ROK-946).
 * Handles automatic phase advancement and rehydration on startup.
 *
 * ROK-1253 — the same queue now carries two job names: `phase-transition`
 * (deadline-driven) and `grace-advance` (re-evaluate quorum after grace
 * window). The processor branches on `job.name`.
 */
import {
  Inject,
  Logger,
  OnModuleInit,
  ConflictException,
  BadRequestException,
  forwardRef,
} from '@nestjs/common';
import { bestEffortInit } from '../../common/lifecycle.util';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Job } from 'bullmq';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import type { LineupStatus } from '../../drizzle/schema';
import {
  LINEUP_GRACE_ADVANCE,
  LINEUP_PHASE_QUEUE,
  LINEUP_PHASE_TRANSITION,
  NEXT_PHASE,
  type LineupGraceAdvanceJobData,
  type LineupPhaseJobData,
} from './lineup-phase.constants';
import { LineupPhaseQueueService } from './lineup-phase.queue';
import {
  clearHeldClaim,
  releaseGraceClaim,
} from './lineup-grace-claim.helpers';
import { rehydratePendingJobs as rehydratePendingJobsFor } from './lineup-phase-rehydrate.helpers';
import { EmbedSyncQueueService } from '../../discord-bot/queues/embed-sync.queue';
import { SettingsService } from '../../settings/settings.service';
import { LineupsGateway } from '../lineups.gateway';
import { ActivityLogService } from '../../activity-log/activity-log.service';
import { LineupNotificationService } from '../lineup-notification.service';
import { isPauseActive } from '../lineups-auto-advance.helpers';
import { runStatusTransition } from '../lineups-transition.helpers';
import { advanceGuardFrom } from '../lineups-advance-guard.helpers';
import {
  isExtendedWindowStillOpen,
  runBuildingDeadlineGuard,
  type BuildingDeadlineDeps,
} from '../lineup-building-deadline.helpers';
import { TiebreakerService } from '../tiebreaker/tiebreaker.service';
import {
  checkBuildingQuorum,
  checkVotingQuorum,
  type QuorumResult,
} from '../quorum/quorum-check.helpers';
import { clearTieHold } from '../tiebreaker/tie-hold.helpers';
import { detectTies } from '../tiebreaker/tiebreaker-detect.helpers';
import {
  announceDecidedIfLanded,
  dropStalePick,
  holdForTie,
  recordTieFromError,
  type TieHoldDeps,
} from './lineup-phase-tie.helpers';

/**
 * ROK-1363: a deadline-driven transition error is an EXPECTED no-op (swallow,
 * don't retry) only when:
 *  - `ConflictException` — the conditional UPDATE lost a CAS race (another job
 *    or the grace/operator path already advanced the row), or
 *  - `BadRequestException` carrying `TIEBREAKER_REQUIRED` — a deadline
 *    `voting → decided` hit a tie; the lineup stays in `voting` for operator
 *    resolution and retrying cannot break the tie (mirrors the grace path).
 * Any other error (transient DB, activity-log, unexpected) must propagate so
 * BullMQ retries the job rather than dropping the transition silently.
 */
export function isExpectedTransitionNoop(err: unknown): boolean {
  if (err instanceof ConflictException) return true;
  if (err instanceof BadRequestException) {
    const res = err.getResponse();
    const message =
      typeof res === 'string' ? res : (res as { message?: unknown })?.message;
    return message === 'TIEBREAKER_REQUIRED';
  }
  return false;
}

@Processor(LINEUP_PHASE_QUEUE)
export class LineupPhaseProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(LineupPhaseProcessor.name);

  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    private readonly queueService: LineupPhaseQueueService,
    /** ROK-1253: injected for the grace-advance re-quorum-check path. */
    private readonly settings: SettingsService,
    /** ROK-1253: gateway emit on grace-driven status flip flows through
     *  `runStatusTransition`; kept here to bundle into TransitionDeps and
     *  for any future direct broadcast needs from this processor. */
    private readonly lineupsGateway: LineupsGateway,
    /** ROK-1370: embed heal when a deadline archive clears linked polls. */
    private readonly embedSyncQueue: EmbedSyncQueueService,
    /**
     * ROK-1253 rework: grace-driven `voting → decided` (and `building →
     * voting`) now routes through `runStatusTransition` so it triggers
     * tiebreaker detection, matching, activity logging, voting-open /
     * decided notifications, and the gateway emit. The bypassing UPDATE
     * silently skipped all of those side-effects.
     */
    private readonly activityLog: ActivityLogService,
    private readonly lineupNotifications: LineupNotificationService,
    /** ROK-1473: carries the entered-scheduling hook (poll card post). */
    private readonly eventEmitter: EventEmitter2,
    /** ROK-1443: the no-nominations abort resets the tiebreaker (AbortDeps). */
    @Inject(forwardRef(() => TiebreakerService))
    private readonly tiebreaker: TiebreakerService,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    await bestEffortInit(
      'LineupPhaseProcessor',
      this.logger,
      () => this.rehydratePendingJobs(),
      { retries: 3 },
    );
  }

  /**
   * ROK-1443: the BODY moved to `lineup-phase-rehydrate.helpers.ts` (D15
   * file-size extraction) but the METHOD stays on the instance — it is the
   * seam `lineup-auto-advance-grace.integration.spec.ts` (ROK-1253 REWORK-2
   * / REWORK-5) reaches through to drive startup rehydration without a full
   * module re-init. Removing it broke that protected spec with
   * `TypeError: phaseProcessor.rehydratePendingJobs is not a function`.
   */
  private async rehydratePendingJobs(): Promise<void> {
    await rehydratePendingJobsFor({
      db: this.db,
      queueService: this.queueService,
      logger: this.logger,
    });
  }

  /** Process a phase or grace-advance job (branches on `job.name`). */
  async process(
    job: Job<LineupPhaseJobData | LineupGraceAdvanceJobData>,
  ): Promise<void> {
    if (job.name === LINEUP_GRACE_ADVANCE) {
      const { lineupId } = job.data;
      this.logger.debug(`Processing grace-advance for lineup ${lineupId}`);
      await this.processGraceAdvance(lineupId);
      return;
    }
    if (job.name === LINEUP_PHASE_TRANSITION) {
      const { lineupId, targetStatus } = job.data as LineupPhaseJobData;
      this.logger.debug(
        `Processing phase transition for lineup ${lineupId} → ${targetStatus}`,
      );
      await this.executeTransition(lineupId, targetStatus);
      return;
    }
    this.logger.warn(`Unknown lineup-phase job name: ${job.name}`);
  }

  /**
   * ROK-1253: Re-evaluate quorum after the grace window has elapsed.
   * Bails out as no-op for stale rows: status moved on, pause armed during
   * the wait, or the timestamp was cleared by a mutation that broke quorum.
   */
  private async processGraceAdvance(lineupId: number): Promise<void> {
    const [lineup] = await this.findLineup(lineupId);
    if (!lineup) return;
    if (lineup.status !== 'building' && lineup.status !== 'voting') return;
    // Architect correction #3: belt-and-suspenders pause check; the
    // backwards-revert side-effect already cancels the job, but cancel
    // can race with the worker pulling the job off the queue.
    if (await isPauseActive(this.db, this.settings, lineup)) return;
    if (lineup.pendingAdvanceAt === null) return;
    // ROK-1374: a human pick on an open hold decides on its own terms.
    // Quorum is the pre-deadline "everyone submitted" predicate; a tie the
    // DEADLINE detected closed the vote without that ritual, so asking quorum
    // here reports "not ready" WITHOUT the tie and would release the pick's
    // claim in silence — the dead-end, one layer deeper (first fleet run of
    // smoke scenario 29). The pick is checked against the LIVE tie instead,
    // so a vote that moved after the pick still retires it (Q2).
    if (lineup.status === 'voting' && lineup.tiePickGameId !== null) {
      const decided = await this.decideFromPick(
        lineupId,
        lineup,
        lineup.tiePickGameId,
      );
      if (decided) return;
    }
    const quorum: QuorumResult =
      lineup.status === 'building'
        ? await checkBuildingQuorum(this.db, this.settings, lineup)
        : await checkVotingQuorum(this.db, lineup);
    // ROK-1374 (D3): a tie is checked FIRST. Quorum now reports it rather than
    // handing over a transition the tiebreaker guard is certain to reject, so
    // the doomed `voting → decided` attempt never happens at all.
    if (quorum.tie) {
      await holdForTie(this.tieHoldDeps(), lineup, quorum.tie);
      return;
    }
    if (!quorum.ready) {
      // ROK-2454: scoped to the claim judged here, so a quorum break + recover
      // while this worker ran keeps the newer claim (and its queued job).
      await clearHeldClaim(this.db, lineupId, lineup.pendingAdvanceAt);
      return;
    }
    // A hold left behind by a tie that a later vote dissolved would report
    // `awaiting_pick` on a decided lineup and, after an operator revert,
    // swallow the next tie's announce edge. The vote is decisive now.
    if (lineup.tieDetectedAt) await clearTieHold(this.db, lineupId);
    await this.runGraceTransition(lineupId, lineup);
  }

  /**
   * The pick decides when its game is still in the live tie; a pick the vote
   * no longer supports is dropped and the hold re-entered. When no tie is left
   * at all (a vote moved during the hold) the vote is closed with a unique
   * top: the hold is history and the vote itself decides — deferring to the
   * quorum predicate here would re-create the deadline dead-end one case over
   * (second review pass, 2026-09-05).
   */
  private async decideFromPick(
    lineupId: number,
    lineup: typeof schema.communityLineups.$inferSelect,
    pick: number,
  ): Promise<boolean> {
    const tie = await detectTies(this.db, lineupId);
    if (!tie) {
      await clearTieHold(this.db, lineupId);
      await this.runGraceTransition(lineupId, lineup);
      return true;
    }
    if (tie.tiedGameIds.includes(pick)) {
      await this.runGraceTransition(lineupId, lineup, pick);
      await announceDecidedIfLanded(this.tieHoldDeps(), lineupId);
      return true;
    }
    await dropStalePick(this.tieHoldDeps(), lineup, pick, tie);
    await holdForTie(this.tieHoldDeps(), lineup, tie);
    return true;
  }

  /**
   * Route the grace flip through `runStatusTransition` (ROK-1253 rework
   * for Codex finding #1). Doing so preserves:
   *  - tiebreaker detection on `voting → decided`
   *  - matching algorithm + decided notifications
   *  - activity log entries (transition + auto-advance metadata)
   *  - voting-open notifications on `building → voting`
   *  - gateway `lineup:status` emit
   *
   * The previous direct UPDATE bypassed every one of those. A `ConflictException`
   * from `applyStatusUpdate` (status changed mid-grace) is swallowed — same
   * shape as `maybeAutoAdvance`'s try/catch.
   *
   * ROK-1374: `decidedGameId` carries a human tie pick, which is the ONLY way a
   * tied lineup reaches `decided` — nothing derives a winner here.
   *
   * ROK-1374: a `TIEBREAKER_REQUIRED` 400 opens a tie hold before the claim is
   * released. (The prior comment here claimed `pendingAdvanceAt` was left alone
   * "so the banner stays up" — the ROK-1253 rework v2 below had already stopped
   * doing that, which is precisely why a tie went silent.) `processGraceAdvance`
   * normally catches the tie before we get here; this branch covers the race
   * where a vote lands between the quorum check and the transition.
   */
  private async runGraceTransition(
    lineupId: number,
    lineup: typeof schema.communityLineups.$inferSelect,
    decidedGameId?: number,
  ): Promise<void> {
    const targetStatus: LineupStatus =
      lineup.status === 'building' ? 'voting' : 'decided';
    try {
      // ROK-1710: pinned to the target + grace claim judged on `lineup`.
      await runStatusTransition(
        this.buildTransitionDeps(),
        lineupId,
        { status: targetStatus, ...(decidedGameId ? { decidedGameId } : {}) },
        null,
        advanceGuardFrom(lineup),
      );
      this.logger.log(`Lineup ${lineupId} grace-advanced to '${targetStatus}'`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Grace transition for lineup ${lineupId} → '${targetStatus}' failed: ${msg}`,
      );
      // ROK-1374 (D3): record before swallowing. Only the guard's own 400
      // payload counts as a tie — a plain Error carrying the same text is a
      // generic failure and falls through to the cancel + clear below.
      await recordTieFromError(this.tieHoldDeps(), lineup, err);
      // ROK-1253 rework v2 (Codex round 2 P1): when grace hits
      // TIEBREAKER_REQUIRED the BullMQ job is already consumed; if we leave
      // `pendingAdvanceAt` set, `scheduleOrAdvance` refuses to re-schedule
      // and the lineup deadlocks behind the stuck banner. Clear the claim
      // so the next mutation (or operator tiebreaker resolution) can
      // re-trigger cleanly. Same hygiene for any other failure mode.
      //
      // Codex round 3 P2: cancel BEFORE clearing. Once `pendingAdvanceAt`
      // is null, `scheduleOrAdvance` can race ahead and claim a fresh
      // window + enqueue a new `lineup-grace-<id>` job. If we cancelled
      // after the clear, we'd delete that NEW job by ID and leave the
      // row in the same deadlock we're trying to prevent. The consumed
      // job is removed first so the same-ID cancel is a no-op by the
      // time a new one is enqueued. ROK-2454: both are scoped to the claim
      // this worker judged on, so a newer claim keeps its row and its job.
      await releaseGraceClaim(this.db, this.queueService, lineup);
    }
  }

  /** The tie-hold edges live in `lineup-phase-tie.helpers.ts` (file size cap). */
  private tieHoldDeps(): TieHoldDeps {
    return {
      db: this.db,
      logger: this.logger,
      tieDeps: this.lineupNotifications.tieDeps,
      releaseClaim: (lineupId) => this.clearPendingAdvance(lineupId),
    };
  }

  /** ROK-1253: Null `pending_advance_at` when grace re-check sees quorum is gone. */
  private async clearPendingAdvance(lineupId: number): Promise<void> {
    await this.db
      .update(schema.communityLineups)
      .set({ pendingAdvanceAt: null, updatedAt: new Date() })
      .where(eq(schema.communityLineups.id, lineupId));
  }

  /**
   * ROK-1363: bundle the injected services into the `runStatusTransition`
   * dependency object. Shared by the grace and deadline transition paths so
   * the (identical) deps block isn't duplicated.
   */
  private buildTransitionDeps() {
    return {
      db: this.db,
      activityLog: this.activityLog,
      phaseQueue: this.queueService,
      lineupNotifications: this.lineupNotifications,
      lineupsGateway: this.lineupsGateway,
      logger: this.logger,
      eventEmitter: this.eventEmitter,
      embedSyncQueue: this.embedSyncQueue,
    };
  }

  /** ROK-1443: the abort orchestrator's deps = transition deps + tiebreaker. */
  private buildingDeadlineDeps(): BuildingDeadlineDeps {
    return { ...this.buildTransitionDeps(), tiebreaker: this.tiebreaker };
  }

  /**
   * Execute a deadline-driven transition through `runStatusTransition`
   * (ROK-1363). The deadline path previously did a bare UPDATE that bypassed
   * voting-open / decided notifications, the gateway emit, the activity-log
   * entry, the matching algorithm, and tiebreaker detection. Routing it
   * through the canonical orchestrator (mirroring `runGraceTransition`) fires
   * all of them — and `applyStatusUpdate` already schedules the next phase,
   * so we must NOT also schedule here (double-enqueue double-advances).
   *
   * Keep the early stale-job no-op so the common "two jobs raced, one won"
   * case stays a quiet debug log rather than a noisy `validateTransition`
   * throw. The try/catch additionally swallows a late CAS-race
   * `ConflictException` (same shape as `runGraceTransition`).
   */
  private async executeTransition(
    lineupId: number,
    targetStatus: string,
  ): Promise<void> {
    const [lineup] = await this.findLineup(lineupId);
    if (!lineup) {
      this.logger.debug(`Lineup ${lineupId} not found, skipping`);
      return;
    }

    if (this.isStaleJob(lineup, targetStatus)) return;
    if (await this.isRedeliveredAfterExtension(lineup, targetStatus)) return;

    // ROK-1443: fewer than two nominations at the building deadline → extend
    // once, then abort. Deadline job only — the manual operator Advance goes
    // straight to `runStatusTransition` and stays a deliberate override.
    if (
      targetStatus === 'voting' &&
      (await runBuildingDeadlineGuard(this.buildingDeadlineDeps(), lineup))
    ) {
      return;
    }

    try {
      await runStatusTransition(this.buildTransitionDeps(), lineupId, {
        status: targetStatus as LineupStatus,
      });
      this.logger.log(`Lineup ${lineupId} transitioned to '${targetStatus}'`);
    } catch (err) {
      await this.handleDeadlineFailure(lineup, targetStatus, err);
    }
  }

  /**
   * ROK-1363 (Codex P1): only the EXPECTED no-op outcomes are swallowed — a CAS
   * race (another job/path won) or a tie awaiting a human pick. Everything else
   * (transient DB / activity-log / unexpected) is rethrown so BullMQ retries
   * the job instead of silently marking it complete. The bare deadline UPDATE
   * this replaced had no catch, so swallowing everything would have regressed
   * retry semantics.
   *
   * ROK-1374 (D3): record BEFORE swallowing. `isExpectedTransitionNoop` is
   * unchanged — only this caller is — so the tie stays a swallowed no-op while
   * the lineup now carries durable state explaining why it stopped. Any
   * outstanding grace claim is released on the same edge so `scheduleOrAdvance`
   * is never blocked behind a claim nothing will consume.
   */
  private async handleDeadlineFailure(
    lineup: typeof schema.communityLineups.$inferSelect,
    targetStatus: string,
    err: unknown,
  ): Promise<void> {
    if (await recordTieFromError(this.tieHoldDeps(), lineup, err)) {
      await this.clearPendingAdvance(lineup.id);
    }
    if (!isExpectedTransitionNoop(err)) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    this.logger.warn(
      `Deadline transition for lineup ${lineup.id} → '${targetStatus}' no-op: ${msg}`,
    );
  }

  /**
   * ROK-1443 (review M1, narrowed in gate round 3): a `building → voting` job
   * whose lineup has ALREADY been extended and whose extended window is still
   * open fired for a deadline that no longer exists — a BullMQ redelivery, or
   * the base jobId firing after an extension parked its replacement under the
   * `-r` twin. Letting THAT reach the nomination floor is destructive rather
   * than merely redundant: the floor reads `alreadyExtended = 1` and ABORTS a
   * lineup whose extended window is still open. Stale by time, exactly as
   * `isStaleJob` is stale by status — so it gets the same quiet debug no-op.
   *
   * A never-extended lineup is NOT no-oped: an early job there can only extend
   * once, and swallowing it broke the deadline→voting transition the protected
   * ROK-1363 spec drives directly.
   */
  private async isRedeliveredAfterExtension(
    lineup: typeof schema.communityLineups.$inferSelect,
    targetStatus: string,
  ): Promise<boolean> {
    if (targetStatus !== 'voting' || lineup.status !== 'building') return false;
    if (!(await isExtendedWindowStillOpen(this.db, lineup))) return false;
    this.logger.debug(
      `Lineup ${lineup.id} was extended and its window is still open — redelivered job, no-op`,
    );
    return true;
  }

  /** A job whose lineup already left its `from` phase is a quiet no-op. */
  private isStaleJob(
    lineup: typeof schema.communityLineups.$inferSelect,
    targetStatus: string,
  ): boolean {
    const expectedFrom = this.findExpectedFrom(targetStatus);
    if (lineup.status === expectedFrom) return false;
    this.logger.debug(
      `Lineup ${lineup.id} is '${lineup.status}', expected '${expectedFrom}' — stale job, no-op`,
    );
    return true;
  }

  /** Find which phase we expect the lineup to currently be in. */
  private findExpectedFrom(targetStatus: string): string | null {
    for (const [from, to] of Object.entries(NEXT_PHASE)) {
      if (to === targetStatus) return from;
    }
    return null;
  }

  /** Find a lineup by ID. */
  private findLineup(lineupId: number) {
    return this.db
      .select()
      .from(schema.communityLineups)
      .where(eq(schema.communityLineups.id, lineupId))
      .limit(1);
  }
}
