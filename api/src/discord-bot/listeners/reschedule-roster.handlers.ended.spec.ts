/**
 * TDB L4678 (ROK-2406) — the reschedule DM's character and role select menus
 * refuse an ended event, as the Confirm/Tentative buttons already do.
 */
import type { StringSelectMenuInteraction } from 'discord.js';
import {
  handleCharacterSelect,
  handleRoleSelect,
  type SelectCtx,
} from './reschedule-roster.handlers';
import type {
  RescheduleDeps,
  RescheduleEventRow,
} from './reschedule-response.helpers';
import { createDrizzleMock } from '../../common/testing/drizzle-mock';
import { EVENT_ENDED_SIGNUP_MESSAGE } from '../../events/event-ended.helpers';

jest.mock('./reschedule-slot.handlers', () => ({
  ensureRosterAssignment: jest.fn().mockResolvedValue(undefined),
}));

const HOUR = 3600_000;
const LINKED = { id: 5, bannedAt: null, deactivatedAt: null };

/** An event whose scheduled end is `endOffset` hours from now. */
function eventEndingIn(endOffset: number): RescheduleEventRow {
  const end = new Date(Date.now() + endOffset * HOUR);
  return {
    id: 42,
    title: 'Mythic Raid Night',
    cancelledAt: null,
    gameId: null,
    slotConfig: null,
    duration: [new Date(end.getTime() - 2 * HOUR), end],
    extendedUntil: null,
    adHocStatus: null,
  };
}

function setup(event: RescheduleEventRow, values: string[]) {
  const db = createDrizzleMock();
  // findLinkedUserByDiscordId, then (pre-fix) findRescheduleRow → no row.
  db.limit.mockResolvedValueOnce([LINKED]).mockResolvedValueOnce([]);
  const enqueue = jest.fn().mockResolvedValue(undefined);
  const deps = {
    db,
    embedSyncQueue: { enqueue },
    charactersService: {
      findOne: jest.fn().mockResolvedValue({ name: 'Thrall' }),
    },
    activityLog: { log: jest.fn().mockResolvedValue(undefined) },
    logger: { warn: jest.fn(), error: jest.fn(), log: jest.fn() },
  } as unknown as RescheduleDeps;
  const editReply = jest.fn().mockResolvedValue(undefined);
  const interaction = {
    user: { id: 'discord-d' },
    values,
    editReply,
  } as unknown as StringSelectMenuInteraction;
  const editDm = jest.fn().mockResolvedValue(undefined);
  const ctx: SelectCtx = {
    deps,
    interaction,
    eventId: 42,
    lookupEvent: jest.fn().mockResolvedValue(event),
    editDm,
  };
  return { ctx, db, editReply, editDm, enqueue };
}

describe('reschedule select menus — ended event (TDB L4678)', () => {
  it('character select refuses an ended event without reconfirming', async () => {
    const { ctx, db, editReply, editDm, enqueue } = setup(eventEndingIn(-1), [
      'char-1',
    ]);
    await handleCharacterSelect(ctx, undefined);
    expect(editReply).toHaveBeenCalledWith({
      content: EVENT_ENDED_SIGNUP_MESSAGE,
      components: [],
    });
    expect(db.update).not.toHaveBeenCalled();
    expect(editDm).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('role select refuses an ended event without reconfirming', async () => {
    const { ctx, db, editReply, editDm, enqueue } = setup(eventEndingIn(-1), [
      'tank',
    ]);
    await handleRoleSelect(ctx, 'char-1', 'tentative');
    expect(editReply).toHaveBeenCalledWith({
      content: EVENT_ENDED_SIGNUP_MESSAGE,
      components: [],
    });
    expect(db.update).not.toHaveBeenCalled();
    expect(editDm).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('role select refuses an ended ad-hoc session whose end is still ahead', async () => {
    const event = { ...eventEndingIn(2), adHocStatus: 'ended' };
    const { ctx, editReply, enqueue } = setup(event, ['dps']);
    await handleRoleSelect(ctx, undefined, undefined);
    expect(editReply).toHaveBeenCalledWith({
      content: EVENT_ENDED_SIGNUP_MESSAGE,
      components: [],
    });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('role select still reconfirms an event that has not ended', async () => {
    const { ctx, editReply, enqueue } = setup(eventEndingIn(2), ['dps']);
    await handleRoleSelect(ctx, undefined, undefined);
    expect(editReply).not.toHaveBeenCalledWith(
      expect.objectContaining({ content: EVENT_ENDED_SIGNUP_MESSAGE }),
    );
    expect(enqueue).toHaveBeenCalledWith(42, 'reschedule-confirm');
  });
});
