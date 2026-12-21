/**
 * ROK-2418 — `event.cancelled` re-renders every LOCKED-IN poll linked to the
 * event (card + forum starter + open-page nudge via `fireUpdateEmbed`).
 * Unlinked events enqueue nothing; a failure never throws into the cancel.
 *
 * It also hands the event to `SchedulingPollCancelService`, which closes any
 * poll still OPEN on it — even when the locked-in lookup failed.
 */
import {
  createDrizzleMock,
  type MockDb,
} from '../../common/testing/drizzle-mock';
import type { SchedulingPollCancelService } from './scheduling-poll-cancel.service';
import type { SchedulingPollEmbedService } from './scheduling-poll-embed.service';
import { SchedulingPollEventCancelListener } from './scheduling-poll-event-cancel.listener';

function setup() {
  const db: MockDb = createDrizzleMock();
  const fireUpdateEmbed = jest.fn();
  const pollEmbed = {
    fireUpdateEmbed,
  } as unknown as SchedulingPollEmbedService;
  const closePollsForCancelledEvent = jest.fn().mockResolvedValue(undefined);
  const pollCancel = {
    closePollsForCancelledEvent,
  } as unknown as SchedulingPollCancelService;
  const listener = new SchedulingPollEventCancelListener(
    db as never,
    pollEmbed,
    pollCancel,
  );
  return { db, fireUpdateEmbed, closePollsForCancelledEvent, listener };
}

describe('SchedulingPollEventCancelListener (ROK-2418)', () => {
  it('fires one re-render per locked-in poll linked to the event (AC5)', async () => {
    const { db, fireUpdateEmbed, listener } = setup();
    db.where.mockResolvedValueOnce([{ id: 10 }, { id: 11 }]);

    await listener.onEventCancelled({ eventId: 42 });

    expect(fireUpdateEmbed.mock.calls).toEqual([[10], [11]]);
  });

  it('fires nothing when no poll links the event (AC7)', async () => {
    const { db, fireUpdateEmbed, listener } = setup();
    db.where.mockResolvedValueOnce([]);

    await listener.onEventCancelled({ eventId: 42 });

    expect(fireUpdateEmbed).not.toHaveBeenCalled();
  });

  it('ignores a payload without a numeric eventId', async () => {
    const { db, fireUpdateEmbed, closePollsForCancelledEvent, listener } =
      setup();

    await listener.onEventCancelled({ event: { id: 'x' } });

    expect(db.select).not.toHaveBeenCalled();
    expect(fireUpdateEmbed).not.toHaveBeenCalled();
    expect(closePollsForCancelledEvent).not.toHaveBeenCalled();
  });

  it('closes the polls still open on the event', async () => {
    const { db, closePollsForCancelledEvent, listener } = setup();
    db.where.mockResolvedValueOnce([]);

    await listener.onEventCancelled({ eventId: 42 });

    expect(closePollsForCancelledEvent.mock.calls).toEqual([[42]]);
  });

  it('swallows a lookup failure so the cancel never fails (AC8)', async () => {
    const { db, fireUpdateEmbed, closePollsForCancelledEvent, listener } =
      setup();
    db.where.mockRejectedValueOnce(new Error('db down'));

    await expect(
      listener.onEventCancelled({ eventId: 42 }),
    ).resolves.toBeUndefined();
    expect(fireUpdateEmbed).not.toHaveBeenCalled();
    // The open-poll close does not depend on the locked-in lookup.
    expect(closePollsForCancelledEvent.mock.calls).toEqual([[42]]);
  });
});
