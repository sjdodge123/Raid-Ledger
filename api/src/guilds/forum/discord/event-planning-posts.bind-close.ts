/**
 * ROK-2434 (ROK-2419 Q1, ruled "close at once") — binding a forum to a hub
 * makes every live event-planning post of that hub's events, polls and
 * lineups due now, in the bind request: one DB UPDATE, no Discord call. The
 * lock sweep, kicked after the bind lock is released, locks + archives them
 * (a 404 / 10003 / 10008 / 10015 is recorded deleted there; anything else,
 * 50001 included, is retried each tick). Neither step ever fails the bind.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { and, gt, isNull, or, sql } from 'drizzle-orm';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import { planningSubjectGuildWhere } from './event-planning-posts.closes-at.guard';
import { EventPlanningPostsLockSweep } from './event-planning-posts.lock';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

const posts = schema.eventPlanningPosts;

@Injectable()
export class EventPlanningBindClose {
  private readonly logger = new Logger(EventPlanningBindClose.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: ForumDiscordDb,
    private readonly sweep: EventPlanningPostsLockSweep,
  ) {}

  /**
   * Live posts of `guildId`'s subjects that are still open get
   * `closes_at = now`; already-due and deleted rows are untouched, so a
   * rerun changes 0 rows. Returns the row count.
   */
  async closeForBoundHub(guildId: number, now = new Date()): Promise<number> {
    const closed = await this.db
      .update(posts)
      .set({ closesAt: now })
      .where(
        and(
          isNull(posts.discordDeletedAt),
          or(isNull(posts.closesAt), gt(posts.closesAt, now)),
          planningSubjectGuildWhere((g) => sql`${g} = ${guildId}`),
        ),
      )
      .returning({ id: posts.id });
    return closed.length;
  }

  /** {@link closeForBoundHub}, logged instead of thrown (never fails a bind). */
  async closeAfterBind(guildId: number): Promise<number> {
    try {
      return await this.closeForBoundHub(guildId);
    } catch (err) {
      this.report(`close for hub ${guildId}`, err, 'bind-close');
      return 0;
    }
  }

  /** Fire-and-forget lock pass; offline bot ⇒ the 5-minute tick does it. */
  kickSweep(): void {
    this.sweep
      .sweep()
      .catch((err: unknown) => this.report('sweep kick', err, 'bind-kick'));
  }

  private report(what: string, err: unknown, tag: string): void {
    const why = err instanceof Error ? err.message : String(err);
    this.logger.warn(`Planning bind ${what} failed: ${why}`);
    Sentry.captureException(err, { tags: { event_planning_posts: tag } });
  }
}
