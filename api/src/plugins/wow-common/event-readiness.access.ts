/**
 * ROK-1926 (D3) — the one access rule shared by the event readiness
 * endpoints (quest readiness, raid readiness): staff, a member of the event's
 * guild (`GuildAccessService.canView`), or an active signup of the event.
 * Anyone else is refused with 403.
 */
import { ForbiddenException } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../drizzle/schema';
import {
  isStaff,
  type GuildAccessService,
  type GuildActor,
} from '../../guilds/guild-access.service';
import {
  hasActiveSignup,
  type ReadinessEvent,
} from './event-quest-readiness.query';

/**
 * @throws ForbiddenException unless staff, the event guild's member, or an
 * active signup of the event.
 * @returns true for staff or a member of the event's guild hub — the audience
 * for the ROK-2387 owner Discord names (Lead ruling 2026-12-01); false for a
 * signup-only viewer, who is let in but gets no names.
 */
export async function assertCanReadEvent(
  db: PostgresJsDatabase<typeof schema>,
  access: Pick<GuildAccessService, 'canView'>,
  actor: GuildActor,
  eventId: number,
  event: Pick<ReadinessEvent, 'guildId'>,
): Promise<boolean> {
  if (isStaff(actor)) return true;
  if (event.guildId !== null) {
    if (await access.canView(actor, event.guildId)) return true;
  }
  if (await hasActiveSignup(db, eventId, actor.id)) return false;
  throw new ForbiddenException('Not a member of this event or its guild');
}
