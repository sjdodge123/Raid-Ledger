/**
 * What a cancelled event does to the polls linked to it.
 *
 * - ROK-2418: a LOCKED-IN poll's card is re-rendered. Nothing in `lineups`
 *   listened for `event.cancelled`, so the Discord channel card and the hub
 *   forum starter kept saying `LOCKED IN` after the event was called off.
 *   `fireUpdateEmbed` re-renders both (one render path,
 *   `SchedulingPollForumCard.renderMatch`) and nudges open poll pages.
 * - A still-OPEN poll (a reschedule poll on that event) is closed the way an
 *   operator cancel closes it, so nobody keeps voting on a dead event.
 *
 * Fire-and-forget: a failure is logged, never thrown back into the cancel.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { APP_EVENT_EVENTS } from '../../discord-bot/discord-bot.constants';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import { lifecycleEventId } from '../../events/event-lifecycle-payload.helpers';
import { SchedulingPollCancelService } from './scheduling-poll-cancel.service';
import { SchedulingPollEmbedService } from './scheduling-poll-embed.service';

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Ids of the LOCKED-IN polls (`status = 'scheduled'`) linked to an event.
 * Open polls are closed by `SchedulingPollCancelService` instead.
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
    private readonly pollCancel: SchedulingPollCancelService,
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
    await this.pollCancel.closePollsForCancelledEvent(eventId);
  }
}
