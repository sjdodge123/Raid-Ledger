/**
 * Backlog 2582 — a tentative player displaced by someone else's signup gets
 * their own SIGNUP_EVENTS.UPDATED, so the calendar write fan-out re-syncs
 * their Google copy instead of leaving "(Tentative) " until the nightly pass.
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import type * as schema from '../drizzle/schema';
import type { NotificationService } from '../notifications/notification.service';
import type { SettingsService } from '../settings/settings.service';
import type { BenchPromotionService } from './bench-promotion.service';
import type { ExecuteDisplacementParams } from './signups.service.types';
import { SignupsAllocationService } from './signups-allocation.service';
import { SIGNUP_EVENTS } from '../discord-bot/discord-bot.constants';
import * as allocH from './signups-auto-allocate.helpers';
import * as tentH from './signups-tentative.helpers';
import * as tentNotifyH from './signups-tentative-notify.helpers';

const EVENT_ID = 7;
const VICTIM_SIGNUP_ID = 41;
const NEWCOMER_SIGNUP_ID = 42;

function setup() {
  const emit = jest.fn();
  const db = {} as PostgresJsDatabase<typeof schema>;
  const service = new SignupsAllocationService(
    db,
    {} as NotificationService,
    { cancelPromotion: jest.fn() } as unknown as BenchPromotionService,
    { emit } as unknown as EventEmitter2,
    {} as SettingsService,
  );
  return { service, emit, db };
}

function displacementParams(
  tx: PostgresJsDatabase<typeof schema>,
): ExecuteDisplacementParams {
  return {
    tx,
    eventId: EVENT_ID,
    newSignupId: NEWCOMER_SIGNUP_ID,
    role: 'dps',
    victim: { id: 9, signupId: VICTIM_SIGNUP_ID, position: 1 },
    currentAssignments: [],
    roleCapacity: { dps: 1 },
    occupiedPositions: { dps: new Set([1]) },
    findPos: () => 1,
    signupById: new Map(),
    rosterFull: true,
  };
}

describe('SignupsAllocationService tentative displacement (backlog 2582)', () => {
  afterEach(() => jest.restoreAllMocks());

  it("emits SIGNUP_EVENTS.UPDATED for the displaced victim's signup", async () => {
    const { service, emit, db } = setup();
    jest.spyOn(tentH, 'evictVictim').mockResolvedValue('bench');
    jest.spyOn(allocH, 'insertAndConfirmSlot').mockResolvedValue(undefined);
    jest
      .spyOn(tentNotifyH, 'sendDisplacedNotification')
      .mockResolvedValue(undefined);
    jest
      .spyOn(allocH, 'runAutoAllocation')
      .mockImplementation(async (tx, _e, _n, _s, _l, _c, executeFn) => {
        await executeFn(displacementParams(tx));
      });

    await service.autoAllocateSignup(db, EVENT_ID, NEWCOMER_SIGNUP_ID, {
      type: 'mmo',
    });

    expect(emit).toHaveBeenCalledWith(SIGNUP_EVENTS.UPDATED, {
      eventId: EVENT_ID,
      signupId: VICTIM_SIGNUP_ID,
      action: 'tentative_displaced',
    });
  });
});
