/**
 * ROK-2418 — re-render a locked-in poll's card when its linked event is
 * cancelled. Nothing in `lineups` listened for `event.cancelled`, so the
 * Discord channel card and the hub forum starter kept saying `LOCKED IN`
 * after the event was called off. `fireUpdateEmbed` re-renders both (one
 * render path, `SchedulingPollForumCard.renderMatch`) and nudges open poll
 * pages to refetch. Fire-and-forget: a failure is logged, never thrown back
 * into the cancel.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { APP_EVENT_EVENTS } from '../../discord-bot/discord-bot.constants';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import { lifecycleEventId } from '../../guilds/forum/event-discussion/event-discussion.listener';
import { SchedulingPollEmbedService } from './scheduling-poll-embed.service';

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Ids of the LOCKED-IN polls (`status = 'scheduled'`) linked to an event.
 * An open reschedule poll is out of scope (spec Q7).
 */
export async function findLockedInPollsForEvent(
  db: Db,
  eventId: number,
): Promise<number[]> {
  const rows = await db
    .select({ id: schema.communityLineupMatches.id })
    .from(schema.communityLineupMatches)
    .where(
      and(
        eq(schema.communityLineupMatches.linkedEventId, eventId),
        eq(schema.communityLineupMatches.status, 'scheduled'),
      ),
    );
  return rows.map((row) => row.id);
}

@Injectable()
export class SchedulingPollEventCancelListener {
  private readonly logger = new Logger(SchedulingPollEventCancelListener.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly pollEmbed: SchedulingPollEmbedService,
  ) {}

  /** Single cancel and series cancel both emit this per event id. */
  @OnEvent(APP_EVENT_EVENTS.CANCELLED, { async: true })
  async onEventCancelled(payload: unknown): Promise<void> {
    const eventId = lifecycleEventId(payload);
    if (eventId === null) return;
    try {
      const matchIds = await findLockedInPollsForEvent(this.db, eventId);
      for (const matchId of matchIds) this.pollEmbed.fireUpdateEmbed(matchId);
    } catch (err) {
      this.logger.warn(
        `Failed to refresh poll cards for cancelled event ${eventId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
