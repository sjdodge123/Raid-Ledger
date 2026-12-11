import { Logger, ConflictException, BadRequestException } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  createDrizzleMock,
  type MockDb,
} from '../../common/testing/drizzle-mock';
import {
  LineupPhaseProcessor,
  isExpectedTransitionNoop,
} from './lineup-phase.processor';
import { LineupPhaseQueueService } from './lineup-phase.queue';

// ROK-1374 (D3): the tie assertions below are CALLER-level. `openTieHold` is
// mocked (its own DB behaviour is not under test here) but
// `readTieFromTransitionError` is the REAL predicate, so these tests pin the
// exact error shapes that do and do not open a hold.
jest.mock('../quorum/quorum-check.helpers', () => ({
  checkBuildingQuorum: jest.fn(),
  checkVotingQuorum: jest.fn(),
}));
jest.mock('../tiebreaker/tie-hold.helpers', () => ({
  ...jest.requireActual('../tiebreaker/tie-hold.helpers'),
  openTieHold: jest.fn(),
}));
jest.mock('../tiebreaker/tie-notify.helpers', () => ({
  announceTieDetected: jest.fn(),
  announceTieDecided: jest.fn(),
}));
jest.mock('../tiebreaker/tiebreaker-detect.helpers', () => ({
  ...jest.requireActual('../tiebreaker/tiebreaker-detect.helpers'),
  detectTies: jest.fn(),
}));

jest.mock('../lineups-transition.helpers', () => ({
  runStatusTransition: jest.fn(),
}));
// ROK-1443: the building-deadline floor is a caller-level concern here — the
// guard's own DB behaviour has its own unit + integration specs.
jest.mock('../lineup-building-deadline.helpers', () => ({
  runBuildingDeadlineGuard: jest.fn(),
  isExtendedWindowStillOpen: jest.fn(),
}));

import { BadRequestException as BadRequest } from '@nestjs/common';
import { checkVotingQuorum } from '../quorum/quorum-check.helpers';
import { openTieHold } from '../tiebreaker/tie-hold.helpers';
import {
  announceTieDecided,
  announceTieDetected,
} from '../tiebreaker/tie-notify.helpers';
import { detectTies } from '../tiebreaker/tiebreaker-detect.helpers';
import { runStatusTransition } from '../lineups-transition.helpers';
import {
  isExtendedWindowStillOpen,
  runBuildingDeadlineGuard,
} from '../lineup-building-deadline.helpers';
import {
  LINEUP_GRACE_ADVANCE,
  LINEUP_PHASE_TRANSITION,
} from './lineup-phase.constants';

describe('LineupPhaseProcessor', () => {
  let processor: LineupPhaseProcessor;
  let mockDb: MockDb;
  let errorSpy: jest.SpyInstance;
  let queueMock: {
    scheduleTransition: jest.Mock;
    cancelGraceAdvance: jest.Mock;
  };

  beforeEach(() => {
    mockDb = createDrizzleMock();

    queueMock = {
      scheduleTransition: jest.fn(),
      cancelGraceAdvance: jest.fn(),
    };
    const mockQueueService = queueMock as unknown as LineupPhaseQueueService;

    // ROK-1253: settings + gateway + activityLog + lineupNotifications are
    // injected for the grace-advance path (rework routes through
    // runStatusTransition); the rehydration tests below don't exercise them.
    const mockSettings = { get: jest.fn() } as never;
    const mockGateway = { emitStatusChange: jest.fn() } as never;
    const mockEmbedSyncQueue = { enqueue: jest.fn() } as never;
    const mockActivityLog = { log: jest.fn() } as never;
    const mockLineupNotifications = {} as never;
    processor = new LineupPhaseProcessor(
      mockDb as never,
      mockQueueService,
      mockSettings,
      mockGateway,
      mockEmbedSyncQueue,
      mockActivityLog,
      mockLineupNotifications,
      // ROK-1473: entered-scheduling hook emitter (unused by these tests).
      { emit: jest.fn() } as never,
      // ROK-1443: tiebreaker (abort path; unused by these tests).
      { reset: jest.fn() } as never,
    );

    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  describe('onModuleInit', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('resolves without throwing when rehydration fails', async () => {
      mockDb.where.mockRejectedValue(new Error('DB connection refused'));

      const p = processor.onModuleInit();
      for (let i = 0; i < 3; i++) {
        await jest.advanceTimersByTimeAsync(10_000);
      }
      await expect(p).resolves.toBeUndefined();
    });

    it('logs the error when rehydration fails', async () => {
      mockDb.where.mockRejectedValue(new Error('DB connection refused'));

      const p = processor.onModuleInit();
      for (let i = 0; i < 3; i++) {
        await jest.advanceTimersByTimeAsync(10_000);
      }
      await p;

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('LineupPhaseProcessor'),
        expect.any(String),
      );
    });

    it('resolves normally when rehydration succeeds', async () => {
      mockDb.where.mockResolvedValueOnce([]);

      await expect(processor.onModuleInit()).resolves.toBeUndefined();
      expect(errorSpy).not.toHaveBeenCalled();
    });

    /**
     * ROK-1443 gate fix: D15 moved the rehydration BODY into
     * `lineup-phase-rehydrate.helpers.ts`, but the METHOD must stay on the
     * instance — `lineup-auto-advance-grace.integration.spec.ts` (ROK-1253
     * REWORK-2 / REWORK-5) drives startup rehydration through
     * `(phaseProcessor as {...}).rehydratePendingJobs()`. Delete the thin
     * delegate and this fails with
     * `expect(received).toBe(expected) // Expected: "function" / Received: "undefined"`.
     */
    it('keeps rehydratePendingJobs callable on the instance and delegating to the helper', async () => {
      jest.useRealTimers();
      const seam = processor as unknown as {
        rehydratePendingJobs?: () => Promise<void>;
      };
      expect(typeof seam.rehydratePendingJobs).toBe('function');

      mockDb.where.mockResolvedValueOnce([
        {
          id: 7,
          status: 'building',
          phaseDeadline: new Date(Date.now() + 60_000),
          pendingAdvanceAt: null,
        },
      ]);
      await seam.rehydratePendingJobs?.();

      expect(queueMock.scheduleTransition).toHaveBeenCalledWith(
        7,
        'voting',
        expect.any(Number),
      );
    });
  });

  // ROK-1363 (Codex P1): the deadline path swallows only EXPECTED no-op
  // outcomes; every other error must propagate so BullMQ retries the job.
  describe('isExpectedTransitionNoop', () => {
    it('treats a CAS-race ConflictException as a no-op', () => {
      expect(isExpectedTransitionNoop(new ConflictException('lost race'))).toBe(
        true,
      );
    });

    it('treats a TIEBREAKER_REQUIRED BadRequest as a no-op', () => {
      const err = new BadRequestException({ message: 'TIEBREAKER_REQUIRED' });
      expect(isExpectedTransitionNoop(err)).toBe(true);
    });

    it('does NOT swallow other BadRequest errors (rethrow → retry)', () => {
      const err = new BadRequestException('Invalid transition');
      expect(isExpectedTransitionNoop(err)).toBe(false);
    });

    it('does NOT swallow transient/unexpected errors (rethrow → retry)', () => {
      expect(isExpectedTransitionNoop(new Error('db connection reset'))).toBe(
        false,
      );
      expect(isExpectedTransitionNoop('plain string')).toBe(false);
      expect(isExpectedTransitionNoop(undefined)).toBe(false);
    });
  });
});

// ============================================================================
// ROK-1374 (D3) — record-then-swallow.
//
// `isExpectedTransitionNoop` is UNCHANGED (its four tests above still pass
// untouched). What changed is the caller: before swallowing a tie it opens a
// durable tie hold, so clearing the grace claim no longer means going silent.
// ============================================================================
describe('LineupPhaseProcessor — ROK-1374 tie hold', () => {
  const TIE = { tiedGameIds: [7, 9], voteCount: 3 };
  let mockDb: MockDb;
  let queue: { scheduleTransition: jest.Mock; cancelGraceAdvance: jest.Mock };
  let processor: LineupPhaseProcessor;

  // A faithful row: Drizzle always returns the ROK-1374 tie columns (null when
  // no hold is open). An absent `tiePickGameId` reads as `undefined`, which the
  // processor's `!== null` pick check would take for a pick.
  const votingLineup = {
    id: 42,
    status: 'voting',
    autoAdvancePausedAt: null,
    pendingAdvanceAt: new Date(),
    phaseDeadline: null,
    tieDetectedAt: null,
    tiePickGameId: null,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb = createDrizzleMock();
    mockDb.limit.mockResolvedValue([votingLineup]);
    (openTieHold as jest.Mock).mockResolvedValue({ opened: true });
    // `clearAllMocks` keeps implementations: a rejection configured by an
    // earlier test must not leak into the next one's transition.
    (runStatusTransition as jest.Mock).mockResolvedValue(undefined);
    // The pick branch reads the LIVE tie; tests with a pick set it to TIE.
    (detectTies as jest.Mock).mockResolvedValue(null);
    queue = { scheduleTransition: jest.fn(), cancelGraceAdvance: jest.fn() };
    processor = new LineupPhaseProcessor(
      mockDb as never,
      queue as never,
      { get: jest.fn() } as never,
      {} as never,
      {} as never,
      { log: jest.fn() } as never,
      {} as never,
      { emit: jest.fn() } as never,
      { reset: jest.fn() } as never,
    );
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  const graceJob = { name: LINEUP_GRACE_ADVANCE, data: { lineupId: 42 } };
  const deadlineJob = {
    name: LINEUP_PHASE_TRANSITION,
    data: { lineupId: 42, targetStatus: 'decided' },
  };

  it('grace path: records the tie instead of silently clearing the banner', async () => {
    (checkVotingQuorum as jest.Mock).mockResolvedValue({
      ready: false,
      reason: 'tie awaiting a pick',
      tie: TIE,
    });

    await processor.process(graceJob as never);

    expect(openTieHold).toHaveBeenCalledTimes(1);
    expect(openTieHold).toHaveBeenCalledWith(mockDb, votingLineup, TIE);
    // The doomed transition is never attempted at all.
    expect(runStatusTransition).not.toHaveBeenCalled();
    // ...and the grace claim is still released (ROK-1253 deadlock fix intact).
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ pendingAdvanceAt: null }),
    );
  });

  it('deadline path: records the tie carried by the TIEBREAKER_REQUIRED 400', async () => {
    (runStatusTransition as jest.Mock).mockRejectedValue(
      new BadRequest({ message: 'TIEBREAKER_REQUIRED', ...TIE }),
    );

    await expect(
      processor.process(deadlineJob as never),
    ).resolves.toBeUndefined();

    expect(openTieHold).toHaveBeenCalledTimes(1);
    expect(openTieHold).toHaveBeenCalledWith(mockDb, votingLineup, TIE);
  });

  it('deadline path: a CAS-race conflict is NOT a tie and opens no hold', async () => {
    (runStatusTransition as jest.Mock).mockRejectedValue(
      new ConflictException('lost race'),
    );

    await expect(
      processor.process(deadlineJob as never),
    ).resolves.toBeUndefined();

    expect(openTieHold).not.toHaveBeenCalled();
  });

  // Review 2026-09-05: two of the three detection paths recorded the hold and
  // then went silent. The deadline job is the path the smoke drives (28-30).
  it('deadline path: a NEWLY opened hold announces the tie (D4 edge)', async () => {
    (runStatusTransition as jest.Mock).mockRejectedValue(
      new BadRequest({ message: 'TIEBREAKER_REQUIRED', ...TIE }),
    );
    (openTieHold as jest.Mock).mockResolvedValue({ opened: true });

    await processor.process(deadlineJob as never);

    expect(announceTieDetected).toHaveBeenCalledTimes(1);
    const announced = (announceTieDetected as jest.Mock).mock.calls[0];
    expect(announced[2]).toEqual(votingLineup);
    expect(announced[3]).toEqual(TIE);
  });

  it('deadline path: re-entry on an armed hold announces NOTHING', async () => {
    (runStatusTransition as jest.Mock).mockRejectedValue(
      new BadRequest({ message: 'TIEBREAKER_REQUIRED', ...TIE }),
    );
    (openTieHold as jest.Mock).mockResolvedValue({ opened: false });

    await processor.process(deadlineJob as never);

    expect(announceTieDetected).not.toHaveBeenCalled();
  });

  it('grace path: a pick the vote no longer supports is dropped and the hold re-entered', async () => {
    // Picked 5, but the tie in front of us is 7 vs 9 — a vote moved.
    mockDb.limit.mockResolvedValue([{ ...votingLineup, tiePickGameId: 5 }]);
    (detectTies as jest.Mock).mockResolvedValue(TIE);
    (checkVotingQuorum as jest.Mock).mockResolvedValue({
      ready: false,
      reason: 'tie awaiting a pick',
      tie: TIE,
    });

    await processor.process(graceJob as never);

    expect(runStatusTransition).not.toHaveBeenCalled();
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        tiePickGameId: null,
        tiePickAt: null,
        tiePickBy: null,
      }),
    );
    expect(openTieHold).toHaveBeenCalledTimes(1);
  });

  it('grace path: a dissolved tie clears the stale hold before the ordinary transition', async () => {
    mockDb.limit.mockResolvedValue([
      { ...votingLineup, tieDetectedAt: new Date(), tieGameIds: [7, 9] },
    ]);
    (checkVotingQuorum as jest.Mock).mockResolvedValue({ ready: true });

    await processor.process(graceJob as never);

    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ tieDetectedAt: null, tiePickGameId: null }),
    );
    expect(runStatusTransition).toHaveBeenCalledTimes(1);
    expect(openTieHold).not.toHaveBeenCalled();
  });

  // ROK-1374 (LEAD CORRECTION 2026-09-05): the pick is a GAME. A tie plus a
  // human pick is decidable, so the grace job runs the ordinary transition
  // carrying `decidedGameId` — no LINEUP_TIEBREAKER_START job, no mode.
  it('grace path: a NEWLY opened hold announces the tie exactly once (D4 edge)', async () => {
    (checkVotingQuorum as jest.Mock).mockResolvedValue({
      ready: false,
      reason: 'tie awaiting a pick',
      tie: TIE,
    });
    (openTieHold as jest.Mock).mockResolvedValue({ opened: true });

    await processor.process(graceJob as never);

    expect(announceTieDetected).toHaveBeenCalledTimes(1);
    expect(announceTieDetected).toHaveBeenCalledWith(
      undefined,
      expect.anything(),
      votingLineup,
      TIE,
    );
  });

  it('grace path: re-entry on an armed hold announces NOTHING', async () => {
    (checkVotingQuorum as jest.Mock).mockResolvedValue({
      ready: false,
      reason: 'tie awaiting a pick',
      tie: TIE,
    });
    (openTieHold as jest.Mock).mockResolvedValue({ opened: false });

    await processor.process(graceJob as never);

    expect(openTieHold).toHaveBeenCalledTimes(1);
    expect(announceTieDetected).not.toHaveBeenCalled();
  });

  it('grace path: a pick decides even when quorum reports NOT READY (deadline-closed vote, no submit ritual)', async () => {
    mockDb.limit.mockResolvedValue([{ ...votingLineup, tiePickGameId: 9 }]);
    (detectTies as jest.Mock).mockResolvedValue(TIE);
    (checkVotingQuorum as jest.Mock).mockResolvedValue({
      ready: false,
      reason: '2 expected voter(s) have not submitted',
    });

    await processor.process(graceJob as never);

    expect(runStatusTransition).toHaveBeenCalledTimes(1);
    expect(runStatusTransition).toHaveBeenCalledWith(
      expect.anything(),
      42,
      { status: 'decided', decidedGameId: 9 },
      null,
      undefined,
    );
    expect(openTieHold).not.toHaveBeenCalled();
  });

  it('grace path: a pick whose tie DISSOLVED decides on the vote instead of dead-ending', async () => {
    mockDb.limit.mockResolvedValue([
      { ...votingLineup, tieDetectedAt: new Date(), tiePickGameId: 9 },
    ]);
    (detectTies as jest.Mock).mockResolvedValue(null);
    (checkVotingQuorum as jest.Mock).mockResolvedValue({
      ready: false,
      reason: '2 expected voter(s) have not submitted',
    });

    await processor.process(graceJob as never);

    expect(runStatusTransition).toHaveBeenCalledTimes(1);
    expect(runStatusTransition).toHaveBeenCalledWith(
      expect.anything(),
      42,
      { status: 'decided' },
      null,
      undefined,
    );
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ tieDetectedAt: null, tiePickGameId: null }),
    );
  });

  it('grace path: a pick that LANDED announces DECIDED; one that did not stays quiet', async () => {
    (detectTies as jest.Mock).mockResolvedValue(TIE);
    (checkVotingQuorum as jest.Mock).mockResolvedValue({
      ready: false,
      reason: 'tie awaiting a pick',
      tie: TIE,
    });
    mockDb.limit
      .mockResolvedValueOnce([{ ...votingLineup, tiePickGameId: 9 }])
      .mockResolvedValueOnce([
        { ...votingLineup, status: 'decided', tiePickGameId: 9 },
      ]);

    await processor.process(graceJob as never);

    expect(announceTieDecided).toHaveBeenCalledTimes(1);
    expect(announceTieDecided).toHaveBeenCalledWith(
      undefined,
      mockDb,
      expect.anything(),
      expect.objectContaining({ id: 42, status: 'decided' }),
    );

    jest.mocked(announceTieDecided).mockClear();
    mockDb.limit
      .mockResolvedValueOnce([{ ...votingLineup, tiePickGameId: 9 }])
      .mockResolvedValueOnce([
        { ...votingLineup, status: 'voting', tiePickGameId: 9 },
      ]);

    await processor.process(graceJob as never);

    expect(announceTieDecided).not.toHaveBeenCalled();
  });

  it('grace path: a picked game turns the tie into a decided transition', async () => {
    mockDb.limit.mockResolvedValue([{ ...votingLineup, tiePickGameId: 9 }]);
    (detectTies as jest.Mock).mockResolvedValue(TIE);
    (checkVotingQuorum as jest.Mock).mockResolvedValue({
      ready: false,
      reason: 'tie awaiting a pick',
      tie: TIE,
    });

    await processor.process(graceJob as never);

    expect(runStatusTransition).toHaveBeenCalledWith(
      expect.anything(),
      42,
      { status: 'decided', decidedGameId: 9 },
      null,
      undefined,
    );
    // The hold is NOT re-entered — re-entry here would be pure noise, and the
    // lineup is leaving `voting` anyway.
    expect(openTieHold).not.toHaveBeenCalled();
  });

  it('grace path: a tie with no pick holds and never transitions', async () => {
    mockDb.limit.mockResolvedValue([{ ...votingLineup, tiePickGameId: null }]);
    (checkVotingQuorum as jest.Mock).mockResolvedValue({
      ready: false,
      reason: 'tie awaiting a pick',
      tie: TIE,
    });

    await processor.process(graceJob as never);

    expect(openTieHold).toHaveBeenCalledTimes(1);
    expect(runStatusTransition).not.toHaveBeenCalled();
  });

  // REWORK-4 shape: `lineup-auto-advance-grace.integration.spec.ts:1027`
  // rejects with a PLAIN Error, not a BadRequestException. It must keep taking
  // the generic-failure path — clear, no tie hold.
  it('grace path: a plain Error(TIEBREAKER_REQUIRED) stays a generic failure', async () => {
    (checkVotingQuorum as jest.Mock).mockResolvedValue({ ready: true });
    (runStatusTransition as jest.Mock).mockRejectedValue(
      new Error('TIEBREAKER_REQUIRED'),
    );

    await processor.process(graceJob as never);

    expect(openTieHold).not.toHaveBeenCalled();
    // Batch P: releasing the held claim cancels no job (the running one is
    // the claim's only job).
    expect(queue.cancelGraceAdvance).not.toHaveBeenCalled();
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ pendingAdvanceAt: null }),
    );
  });

  // ROK-2454 (review M2): the failure path releases only the claim it judged.
  it('grace path: a failed transition leaves a NEWER claim and its job alone', async () => {
    (checkVotingQuorum as jest.Mock).mockResolvedValue({ ready: true });
    (runStatusTransition as jest.Mock).mockRejectedValue(new Error('boom'));
    const newer = new Date(votingLineup.pendingAdvanceAt.getTime() + 250);
    mockDb.limit
      .mockResolvedValueOnce([votingLineup])
      .mockResolvedValueOnce([{ pendingAdvanceAt: newer }]);
    await processor.process(graceJob as never);
    expect({
      cancels: queue.cancelGraceAdvance.mock.calls,
      sets: mockDb.set.mock.calls,
    }).toEqual({ cancels: [], sets: [] });
  });

  // ROK-2454 (review M1): the no-quorum clear is compare-and-clear on the claim.
  it('grace path: quorum gone clears only the claim this worker judged', async () => {
    (checkVotingQuorum as jest.Mock).mockResolvedValue({ ready: false });
    await processor.process(graceJob as never);
    const cond = mockDb.where.mock.calls.at(-1)?.[0] as SQL;
    expect(new PgDialect().sqlToQuery(cond).sql).toMatch(
      /"pending_advance_at" = \$\d/,
    );
  });
});

// ROK-1443 (T2): the building-deadline floor sits AFTER the stale-job check and
// BEFORE `runStatusTransition`, and only on a `building → voting` deadline job.
describe('LineupPhaseProcessor — ROK-1443 building deadline floor', () => {
  let processor: LineupPhaseProcessor;
  let mockDb: MockDb;
  const guard = runBuildingDeadlineGuard as jest.Mock;
  const windowOpen = isExtendedWindowStillOpen as jest.Mock;
  const transition = runStatusTransition as jest.Mock;
  let activityLog: { log: jest.Mock };

  const buildingLineup = {
    id: 42,
    status: 'building',
    phaseDeadline: new Date(Date.now() - 60_000),
    pendingAdvanceAt: null,
    tiePickGameId: null,
    tieDetectedAt: null,
  };
  const votingJob = {
    name: LINEUP_PHASE_TRANSITION,
    data: { lineupId: 42, targetStatus: 'voting' },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb = createDrizzleMock();
    mockDb.limit.mockResolvedValue([buildingLineup]);
    transition.mockResolvedValue(undefined);
    guard.mockResolvedValue(false);
    windowOpen.mockResolvedValue(false);
    activityLog = { log: jest.fn() };
    processor = new LineupPhaseProcessor(
      mockDb as never,
      { scheduleTransition: jest.fn(), cancelGraceAdvance: jest.fn() } as never,
      { get: jest.fn() } as never,
      {} as never,
      {} as never,
      activityLog as never,
      {} as never,
      { emit: jest.fn() } as never,
      { reset: jest.fn() } as never,
    );
  });

  it('does not transition when the guard handled the expiry (extend/abort)', async () => {
    guard.mockResolvedValue(true);
    await processor.process(votingJob as never);
    expect(transition).not.toHaveBeenCalled();
    expect(guard).toHaveBeenCalledTimes(1);
    expect(guard.mock.calls[0][1]).toBe(buildingLineup);
  });

  it('transitions normally when the guard says the floor is met', async () => {
    guard.mockResolvedValue(false);
    await processor.process(votingJob as never);
    expect(transition).toHaveBeenCalledTimes(1);
    expect(transition.mock.calls[0][1]).toBe(42);
    expect(transition.mock.calls[0][2]).toEqual({ status: 'voting' });
  });

  it('hands the guard the abort deps: transition deps plus the tiebreaker', async () => {
    guard.mockResolvedValue(true);
    await processor.process(votingJob as never);
    expect(guard.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        tiebreaker: expect.objectContaining({ reset: expect.any(Function) }),
        phaseQueue: expect.anything(),
        activityLog: expect.anything(),
      }),
    );
  });

  it('is scoped to building → voting: a voting → decided deadline never asks', async () => {
    mockDb.limit.mockResolvedValue([{ ...buildingLineup, status: 'voting' }]);
    await processor.process({
      name: LINEUP_PHASE_TRANSITION,
      data: { lineupId: 42, targetStatus: 'decided' },
    } as never);
    expect(guard).not.toHaveBeenCalled();
    expect(transition).toHaveBeenCalledTimes(1);
  });

  it('cannot resurrect a stale job: a voting row on a voting job skips both', async () => {
    mockDb.limit.mockResolvedValue([{ ...buildingLineup, status: 'voting' }]);
    await processor.process(votingJob as never);
    expect(guard).not.toHaveBeenCalled();
    expect(transition).not.toHaveBeenCalled();
  });

  // ROK-1443 (review M1, narrowed in gate round 3): the floor decides
  // extend-vs-abort off the activity log alone, so a redelivered job arriving
  // AFTER an extension reads `alreadyExtended = 1` and aborts a live lineup.
  // That — and ONLY that — is the case the processor no-ops before the floor.
  it('redelivered voting job after an extension: a still-open extended window is a no-op, not an abort', async () => {
    mockDb.limit.mockResolvedValue([
      { ...buildingLineup, phaseDeadline: new Date(Date.now() + 30 * 60_000) },
    ]);
    windowOpen.mockResolvedValue(true);
    guard.mockResolvedValue(true);

    await processor.process(votingJob as never);

    expect(guard).not.toHaveBeenCalled();
    expect(transition).not.toHaveBeenCalled();
    expect(activityLog.log).not.toHaveBeenCalled();
  });

  // The narrowing itself: a lineup that has NEVER been extended keeps the
  // historic behaviour even with a future deadline. Swallowing this case broke
  // the protected ROK-1363 spec, which fires the deadline job early by design.
  it('never-extended lineup with a future deadline still reaches the floor and advances', async () => {
    mockDb.limit.mockResolvedValue([
      { ...buildingLineup, phaseDeadline: new Date(Date.now() + 30 * 60_000) },
    ]);
    windowOpen.mockResolvedValue(false);
    guard.mockResolvedValue(false); // floor met — two or more nominations

    await processor.process(votingJob as never);

    expect(guard).toHaveBeenCalledTimes(1);
    expect(transition).toHaveBeenCalledTimes(1);
    expect(transition.mock.calls[0][2]).toEqual({ status: 'voting' });
  });

  it('asks the extension question only for a building → voting job', async () => {
    mockDb.limit.mockResolvedValue([{ ...buildingLineup, status: 'voting' }]);

    await processor.process({
      name: LINEUP_PHASE_TRANSITION,
      data: { lineupId: 42, targetStatus: 'decided' },
    } as never);

    expect(windowOpen).not.toHaveBeenCalled();
    expect(transition).toHaveBeenCalledTimes(1);
  });

  it('a genuinely expired deadline still reaches the floor', async () => {
    mockDb.limit.mockResolvedValue([
      { ...buildingLineup, phaseDeadline: new Date(Date.now() - 1_000) },
    ]);
    windowOpen.mockResolvedValue(false);
    guard.mockResolvedValue(true);

    await processor.process(votingJob as never);

    expect(guard).toHaveBeenCalledTimes(1);
    expect(transition).not.toHaveBeenCalled();
  });

  it('a building row with no deadline at all still reaches the floor', async () => {
    mockDb.limit.mockResolvedValue([
      { ...buildingLineup, phaseDeadline: null },
    ]);
    windowOpen.mockResolvedValue(false);
    guard.mockResolvedValue(true);

    await processor.process(votingJob as never);

    expect(guard).toHaveBeenCalledTimes(1);
  });
});
