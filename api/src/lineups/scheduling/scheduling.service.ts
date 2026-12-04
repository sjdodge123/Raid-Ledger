/**
 * Scheduling poll service (ROK-965).
 * Manages time slot suggestions, voting, and event creation for match groups.
 */
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { GameActivityNudge } from '../../discord-bot/channel-lifecycle/channel-lifecycle.nudge';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type {
  ScheduleVoteSource,
  ScheduleVoteStance,
  ToggleScheduleVoteResponseDto,
  SchedulePollPageResponseDto,
  SchedulingBannerDto,
  OtherPollsResponseDto,
  AggregateGameTimeResponse,
} from '@raid-ledger/contract';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import { EventsService } from '../../events/events.service';
import { SignupsService } from '../../events/signups.service';
import { writeSlotTap } from './scheduling-vote-write.helpers';
import {
  insertScheduleSlot,
  insertScheduleVote,
  deleteAllUserVotesForMatch,
  ensureMatchMember,
} from './scheduling-query.helpers';
import {
  loadSchedulePollInputs,
  assembleSchedulePollResponse,
} from './scheduling-poll-page.helpers';
import { assertMayLockInSlot } from './scheduling-lock-in.helpers';
import {
  loadMatchAvailability,
  loadOtherPolls,
  type SideReadViewer,
} from './scheduling-side-reads.helpers';
import { findMatchById } from '../lineups-match-query.helpers';
import { buildBannerForUser } from './scheduling-banner.helpers';
import { LineupNotificationService } from '../lineup-notification.service';
import { SchedulingPollEmbedService } from './scheduling-poll-embed.service';
import { SchedulingUnanimousService } from './scheduling-unanimous.service';
import { syncSchedulingSubmittedAt } from './scheduling-submitted-at.helpers';
import { lockMatchMember } from './scheduling-member-lock.helpers';
import {
  findSlotOrThrow,
  createLockedInEvent,
} from './scheduling-event.helpers';
import {
  assertSchedulingEnabled,
  assertSchedulable,
  assertSlotBelongsToMatch,
  assertNoDuplicateSlot,
  assertCallerMayVote,
  assertCallerMayViewPoll,
} from './scheduling-guard.helpers';
import {
  archiveAndNotifyCancel,
  normalizeReason,
} from './scheduling-cancel.helpers';
import { NotificationService } from '../../notifications/notification.service';
import { errorStack } from '../../common/error-format.helpers';
import { GuildAccessService } from '../../guilds/guild-access.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { emitPollVotedFor } from '../lineup-lifecycle-emit.helpers';
import { PluginRegistryService } from '../../plugins/plugin-host/plugin-registry.service';

@Injectable()
export class SchedulingService {
  private readonly logger = new Logger(SchedulingService.name);

  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    private readonly eventsService: EventsService,
    private readonly signupsService: SignupsService,
    private readonly lineupNotifications: LineupNotificationService,
    private readonly pollEmbed: SchedulingPollEmbedService,
    private readonly notifications: NotificationService,
    private readonly unanimous: SchedulingUnanimousService,
    private readonly guildAccess: GuildAccessService,
    @Optional() private readonly nudge?: GameActivityNudge,
    @Optional() private readonly events?: EventEmitter2,
    // ROK-2372: the LFG grouping adapters (global PluginHostModule).
    @Optional() private readonly pluginRegistry?: PluginRegistryService,
  ) {}

  /**
   * Get the full scheduling poll page data for a match.
   *
   * ROK-1306: validates the match belongs to the URL's lineup so a stale
   * `matchId` from another lineup can't be served under a different lineup's
   * URL (which previously surfaced the wrong game's poll on the page).
   */
  async getSchedulePoll(
    lineupId: number,
    matchId: number,
    userId: number | null,
    callerRole: string | null = null,
  ): Promise<SchedulePollPageResponseDto> {
    const match = await this.findMatchOrThrow(matchId);
    if (match.lineupId !== lineupId)
      throw new NotFoundException('Match not found in this lineup');
    const { pollMatch, lineup, members, slots, voterCount } =
      await loadSchedulePollInputs(this.db, match, matchId, {
        lfgGrouping: this.pluginRegistry,
        logger: this.logger,
      });
    const viewer = userId === null ? null : { id: userId, role: callerRole };
    if (lineup) await assertCallerMayViewPoll(this.db, lineup, viewer);
    // ROK-1302: a lineup that opted out of the scheduling phase has no poll —
    // 404 the page (the decided UI already hides the CTA; this guards a
    // hand-crafted URL or the lazy slot-create path).
    if (lineup && lineup.includeSchedulingPhase === false)
      throw new NotFoundException('Scheduling is disabled for this lineup');
    return assembleSchedulePollResponse(
      this.db,
      { pollMatch, lineup, members, slots, voterCount },
      userId,
      callerRole,
      (ids, h) => this.guildAccess.areMembers(ids, h),
    );
  }

  /**
   * Suggest a new time slot for a match and auto-vote for it.
   *
   * @param source - ROK-1550: where the suggestion was made from. The
   *   auto-vote below is a real vote row, so it inherits this rather than the
   *   helper's `'web'` default — otherwise a "find a better time" off the
   *   Discord card is silently counted as a web vote.
   */
  async suggestSlot(
    matchId: number,
    proposedTime: string,
    userId?: number,
    callerRole?: string,
    source: ScheduleVoteSource = 'web',
  ): Promise<{ id: number }> {
    const match = await this.findMatchOrThrow(matchId);
    assertSchedulingEnabled(match);
    assertSchedulable(match);
    if (userId) {
      const role = callerRole !== undefined ? { role: callerRole } : {};
      await assertCallerMayVote(
        this.db,
        match.lineupId,
        { id: userId, ...role },
        { match, requireActive: true },
      );
    }
    const proposed = new Date(proposedTime);
    if (proposed < new Date()) {
      throw new BadRequestException('Cannot suggest a time in the past');
    }
    await assertNoDuplicateSlot(this.db, matchId, proposed);
    const slot = await insertScheduleSlot(this.db, matchId, proposed, 'user');
    if (userId) await this.autoVoteAndNudge(slot.id, match, userId, source);
    this.pollEmbed.fireUpdateEmbed(matchId);
    return { id: slot.id };
  }

  /**
   * Codex r9 P2: a committed auto-vote is a fresh vote, so it nudges the
   * game's channel lifecycle and emits POLL_VOTED post-commit exactly as
   * `toggleVote` does; a failed (rolled-back) auto-vote does neither.
   */
  private async autoVoteAndNudge(
    slotId: number,
    match: { id: number; lineupId: number; gameId: number | null },
    userId: number,
    source: ScheduleVoteSource,
  ): Promise<void> {
    if (!(await this.autoVoteForSlot(slotId, match.id, userId, source))) return;
    GameActivityNudge.safeTouch(this.nudge, match.gameId);
    emitPollVotedFor(this.events, match, userId, 'yes'); // ROK-2272 S6
  }

  /**
   * Auto-vote for a newly suggested slot and enroll the suggester as a
   * member — atomically, so a partial failure can't leave a voter without
   * membership (they couldn't self-heal: re-suggesting 400s on the 15-min
   * duplicate window). A failure never blocks the suggest itself; the
   * suggester can still tap the slot to vote, which enrolls them.
   *
   * @returns true once the vote's transaction committed.
   */
  private async autoVoteForSlot(
    slotId: number,
    matchId: number,
    userId: number,
    source: ScheduleVoteSource = 'web',
  ): Promise<boolean> {
    try {
      await this.db.transaction(async (tx) => {
        // ROK-2020: serialise with a concurrent participant removal.
        await lockMatchMember(tx, matchId, userId);
        await insertScheduleVote(tx, slotId, userId, 'yes', source);
        await ensureMatchMember(tx, matchId, userId);
        // ROK-1544: the auto-vote is a real vote, so it stamps like one —
        // on the SAME tx, so the stamp can never outlive a rolled-back vote.
        await syncSchedulingSubmittedAt(tx, matchId, userId);
      });
      return true;
    } catch (err) {
      this.logger.warn(
        `Auto-vote failed for slot ${slotId} user ${userId}`,
        errorStack(err),
      );
      return false;
    }
  }

  /**
   * Toggle a member's stance on a schedule slot (ROK-965, ROK-1617).
   *
   * Uses insert-first logic: INSERT ON CONFLICT DO NOTHING is atomic,
   * eliminating the check-then-insert race condition (ROK-1017). An empty
   * return means a row already existed, and the stance rule then decides
   * between changing it and clearing it.
   *
   * @param slotId - Slot being answered.
   * @param userId - The voting member.
   * @param matchId - Match the slot must belong to.
   * @param callerRole - Role, for the private-lineup vote guard.
   * @param stance - `'yes'` (default, the pre-stance behaviour) or `'no'`.
   * @param source - ROK-1550: where the action was initiated. Recorded on the
   *   row, never consulted for authorisation. Defaults to `'web'`.
   * @returns Whether the caller now holds a YES, and their resulting stance.
   */
  async toggleVote(
    slotId: number,
    userId: number,
    matchId: number,
    callerRole?: string,
    stance: ScheduleVoteStance = 'yes',
    source: ScheduleVoteSource = 'web',
  ): Promise<ToggleScheduleVoteResponseDto> {
    const match = await this.findMatchOrThrow(matchId);
    assertSchedulingEnabled(match);
    assertSchedulable(match);
    await assertCallerMayVote(
      this.db,
      match.lineupId,
      { id: userId, ...(callerRole !== undefined ? { role: callerRole } : {}) },
      { match, requireActive: true },
    );
    const slot = await assertSlotBelongsToMatch(this.db, slotId, matchId);
    // Vote write + member enrollment + the ROK-1544 stamp all commit
    // atomically. A partial write would recreate the voter-without-membership
    // state this fixes, and a stamp outside the tx could 500 a request whose
    // vote already committed (client rolls back a vote the server holds).
    // ROK-2020: `writeSlotTap` takes the roster lock first, so a concurrent
    // participant removal can't interleave with this vote + enrolment.
    const action = await this.db.transaction((tx) =>
      writeSlotTap(tx, slot, userId, stance, source),
    );
    this.fireVoteSideEffects(matchId);
    emitPollVotedFor(this.events, match, userId, action.stance);
    GameActivityNudge.safeTouch(this.nudge, match.gameId);
    return { voted: action.stance === 'yes', stance: action.stance };
  }

  /**
   * Post-commit, fire-and-forget reactions to a vote write. Never awaited and
   * never throwing at the voter: a failed embed refresh or unanimity check
   * must not roll back or 500 a vote that already committed.
   */
  private fireVoteSideEffects(matchId: number): void {
    this.pollEmbed.fireUpdateEmbed(matchId);
    // ROK-1632 AC3: the unanimous-time creator DM. `.catch` because an
    // un-awaited rejection would be an unhandled rejection, not a log line.
    void this.unanimous
      .checkMatch(matchId)
      .catch((err: unknown) =>
        this.logger.warn(
          `Unanimous check failed for match ${matchId}: ${String(err)}`,
        ),
      );
  }

  /**
   * Retract all votes by a user for slots belonging to a match.
   *
   * TDB:189: same participation gate as vote/suggest, but WITHOUT the `match`
   * option — so retract stays allowed on an expired poll (no assertPollOpen).
   * ROK-2306: and without `requireActive` — see `CallerMayVoteOptions`.
   */
  async retractAllVotes(
    matchId: number,
    userId: number,
    callerRole?: string,
  ): Promise<void> {
    const match = await this.findMatchOrThrow(matchId);
    assertSchedulingEnabled(match);
    assertSchedulable(match);
    await assertCallerMayVote(this.db, match.lineupId, {
      id: userId,
      ...(callerRole !== undefined ? { role: callerRole } : {}),
    });
    // ROK-1544: no votes left → the member has no answer on record again.
    // Delete + stamp share one tx so the two can never diverge.
    await this.db.transaction(async (tx) => {
      await deleteAllUserVotesForMatch(tx, matchId, userId);
      await syncSchedulingSubmittedAt(tx, matchId, userId);
    });
    this.pollEmbed.fireUpdateEmbed(matchId);
  }

  /**
   * Create an event from a schedule slot — the lock-in.
   *
   * ROK-1610: this works on an EXPIRED poll too, so a group whose deadline
   * slipped can still be scheduled at a time its members already voted for,
   * without re-polling. Only the slot's voters are signed up (unchanged), and
   * they are rostered (ROK-1606).
   */
  async createEventFromSlot(
    matchId: number,
    slotId: number,
    userId: number,
    recurring: boolean = false,
    callerRole?: string,
  ): Promise<{ eventId: number }> {
    const match = await this.findMatchOrThrow(matchId);
    assertSchedulingEnabled(match);
    if (match.linkedEventId) {
      throw new BadRequestException('Event already created for this match');
    }
    const slot = await findSlotOrThrow(this.db, slotId);
    await assertMayLockInSlot(this.db, match, matchId, slot, {
      id: userId,
      ...(callerRole !== undefined ? { role: callerRole } : {}),
    });
    return {
      eventId: await createLockedInEvent(
        {
          db: this.db,
          eventsService: this.eventsService,
          signupsService: this.signupsService,
          lineupNotifications: this.lineupNotifications,
          pollEmbed: this.pollEmbed,
          logger: this.logger,
          events: this.events,
          lfgGrouping: this.pluginRegistry,
        },
        match,
        slot,
        userId,
        recurring,
      ),
    };
  }

  /** Heatmap availability for a match's members (private-poll guarded). */
  getMatchAvailability(
    matchId: number,
    viewer: SideReadViewer,
    weekStart?: Date,
    tzOffset = 0,
  ): Promise<AggregateGameTimeResponse> {
    return loadMatchAvailability(this.db, matchId, viewer, weekStart, tzOffset);
  }

  /** Get the scheduling banner for the events page. */
  async getSchedulingBanner(
    userId: number,
  ): Promise<SchedulingBannerDto | null> {
    return buildBannerForUser(this.db, userId);
  }

  /** Other scheduling polls the viewer is a member of (guarded). */
  getOtherPolls(
    lineupId: number,
    excludeMatchId: number,
    viewer: SideReadViewer,
  ): Promise<OtherPollsResponseDto> {
    return loadOtherPolls(this.db, lineupId, excludeMatchId, viewer);
  }

  /**
   * Cancel/archive a scheduling poll (operator). Archives first (source of
   * truth), then notifies matched voters except the actor. Notification
   * dispatch is fire-safe — a failure is logged, never thrown (ROK-1219).
   */
  async cancelPoll(
    matchId: number,
    actorUserId: number,
    reason?: string | null,
  ): Promise<void> {
    const match = await this.findMatchOrThrow(matchId);
    assertSchedulingEnabled(match);
    assertSchedulable(match);
    await archiveAndNotifyCancel(
      { db: this.db, notifications: this.notifications, logger: this.logger },
      match,
      actorUserId,
      normalizeReason(reason),
      this.events,
    );
    // ROK-1461: archived — re-render so the embed shows "POLL CLOSED".
    this.pollEmbed.fireUpdateEmbed(matchId);
  }

  // -- Private helpers --

  private async findMatchOrThrow(matchId: number) {
    const [match] = await findMatchById(this.db, matchId);
    if (!match) throw new NotFoundException('Match not found');
    return match;
  }
}
