/**
 * ROK-2449: who may join an `event:<id>` room on the `/ad-hoc` namespace.
 *
 * The rule is the REST event read's: `GET /events/:id` (and
 * `GET /events/:id/ad-hoc-roster`) resolve the event through `findOneEvent`,
 * which throws `NotFoundException` for an unknown id and otherwise lets every
 * viewer read it (members in full, others through the public projection).
 * Every `/ad-hoc` socket is already a validated session (handshake
 * middleware, `auth/socket-auth.helpers.ts`), so a socket may join exactly
 * when the event row exists. The check is `assertEventExists` — the same
 * predicate as `findOneEvent`'s 404, as one primary-key lookup, because it
 * runs on every subscribe message.
 *
 * A malformed id, an unknown id and a failed lookup all get the same answer
 * on the socket, so a refused subscribe never tells the client which it was.
 * A failed lookup (anything but "not found") is logged and sent to Sentry.
 */
import { NotFoundException, type Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import { errorStack } from '../common/error-format.helpers';
import { assertEventExists } from './event-find.helpers';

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
 * True when a socket may subscribe to `eventId`; false when the event does
 * not exist or the lookup failed (the latter reported server-side only).
 */
export async function isSubscribableEvent(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
  logger: Pick<Logger, 'error'>,
): Promise<boolean> {
  try {
    await assertEventExists(db, eventId);
    return true;
  } catch (err: unknown) {
    if (!(err instanceof NotFoundException)) {
      logger.error(
        `ad-hoc subscribe lookup failed for event ${eventId}`,
        errorStack(err),
      );
      Sentry.captureException(err, { tags: { adHocSubscribe: 'lookup' } });
    }
    return false;
  }
}

/**
 * Subscribes waiting on their lookup, per socket and event id. The join runs
 * after an await, so an `unsubscribe` for the same id (or a newer subscribe)
 * that lands meanwhile must win over the late join: `cancel` / a newer
 * `start` replace the token, and `settle` then reports the old one stale.
 */
export class PendingSubscribes {
  private readonly bySocket = new WeakMap<object, Map<number, symbol>>();

  start(socket: object, eventId: number): symbol {
    const token = Symbol(`subscribe:${eventId}`);
    const pending = this.bySocket.get(socket) ?? new Map<number, symbol>();
    pending.set(eventId, token);
    this.bySocket.set(socket, pending);
    return token;
  }

  cancel(socket: object, eventId: number): void {
    this.bySocket.get(socket)?.delete(eventId);
  }

  /** True (and cleared) when `token` is still the socket's live subscribe. */
  settle(socket: object, eventId: number, token: symbol): boolean {
    const pending = this.bySocket.get(socket);
    if (pending?.get(eventId) !== token) return false;
    pending.delete(eventId);
    return true;
  }
}
