/**
 * ROK-2449: who may join an `event:<id>` room on the `/ad-hoc` namespace.
 *
 * The rule is the REST event read's, reused rather than restated:
 * `GET /events/:id` (and `GET /events/:id/ad-hoc-roster`) resolve the event
 * through `findOneEvent`, which throws `NotFoundException` for an unknown id
 * and otherwise lets every viewer read it (members in full, others through
 * the public projection). Every `/ad-hoc` socket is already a validated
 * session (handshake middleware, `auth/socket-auth.helpers.ts`), so a socket
 * may join exactly when that lookup succeeds.
 *
 * A malformed id, an unknown id and a failed lookup all get the same answer
 * (`null`), so a refused subscribe never tells the client which it was.
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import { findOneEvent } from './event-find.helpers';

/** Postgres `integer` upper bound — `events.id` is a serial. */
const MAX_EVENT_ID = 2_147_483_647;

/** The `eventId` of a subscribe payload, or null unless it is a valid id. */
export function parseSubscribeEventId(data: unknown): number | null {
  if (data === null || typeof data !== 'object') return null;
  const eventId = (data as { eventId?: unknown }).eventId;
  if (typeof eventId !== 'number' || !Number.isSafeInteger(eventId)) {
    return null;
  }
  return eventId > 0 && eventId <= MAX_EVENT_ID ? eventId : null;
}

/**
 * The event id the socket may subscribe to, or null when it may not: the
 * payload is malformed, the event does not exist, or the lookup failed.
 */
export async function resolveSubscribableEventId(
  db: PostgresJsDatabase<typeof schema>,
  data: unknown,
): Promise<number | null> {
  const eventId = parseSubscribeEventId(data);
  if (eventId === null) return null;
  try {
    await findOneEvent(db, eventId);
    return eventId;
  } catch {
    return null;
  }
}
