/**
 * Payload readers shared by every `APP_EVENT_EVENTS` listener. Lives in
 * `events/` (the emitter's domain) so a listener in any module can read the
 * payload without importing another module's `@Injectable` listener file.
 */

/** The `eventId` every APP_EVENT_EVENTS payload carries, or null. */
export function lifecycleEventId(payload: unknown): number | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const id: unknown = Reflect.get(payload, 'eventId');
  return typeof id === 'number' && Number.isInteger(id) && id > 0 ? id : null;
}
