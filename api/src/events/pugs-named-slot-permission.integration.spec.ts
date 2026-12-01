/**
 * ROK-2391 (security scan finding 1) — a NAMED PUG slot makes the bot DM that
 * Discord user, so only the event's creator and admins/operators may add one.
 * A plain member gets 403, no slot row and no `pug-slot.created` event (the
 * event the DM listener queues the invite from). Share-link creation
 * (ROK-1621) stays open to members.
 */
import { eq } from 'drizzle-orm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { clearAuthUserCache } from '../auth/auth-user-cache';
import { PUG_SLOT_EVENTS } from '../discord-bot/discord-bot.constants';
import {
  createMemberAndLogin,
  createFutureEvent,
} from './signups.integration.spec-helpers';

const NAMED_SLOT = { discordUsername: 'pugtarget', role: 'dps' };

let testApp: TestApp;
let adminToken: string;

interface Fixture {
  eventId: number;
  memberToken: string;
  creatorToken: string;
}

async function seedFixture(): Promise<Fixture> {
  const eventId = await createFutureEvent(testApp, adminToken);
  const member = await createMemberAndLogin(testApp, 'mem', 'mem@test.local');
  const creator = await createMemberAndLogin(testApp, 'own', 'own@test.local');
  await testApp.db
    .update(schema.events)
    .set({ creatorId: creator.userId })
    .where(eq(schema.events.id, eventId));
  return { eventId, memberToken: member.token, creatorToken: creator.token };
}

async function postNamedSlot(eventId: number, token: string) {
  return testApp.request
    .post(`/events/${eventId}/pugs`)
    .set('Authorization', `Bearer ${token}`)
    .send(NAMED_SLOT);
}

async function slotUsernames(eventId: number): Promise<(string | null)[]> {
  const rows = await testApp.db
    .select({ name: schema.pugSlots.discordUsername })
    .from(schema.pugSlots)
    .where(eq(schema.pugSlots.eventId, eventId));
  return rows.map((r) => r.name);
}

function createdEmits(spy: jest.SpyInstance): unknown[] {
  return spy.mock.calls.filter((c) => c[0] === PUG_SLOT_EVENTS.CREATED);
}

describe('ROK-2391 named PUG slots: creator + admins only (integration)', () => {
  let f: Fixture;
  let emitSpy: jest.SpyInstance;

  beforeAll(async () => {
    testApp = await getTestApp();
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  });

  beforeEach(async () => {
    f = await seedFixture();
    emitSpy = jest.spyOn(testApp.app.get(EventEmitter2), 'emit');
  });

  afterEach(async () => {
    emitSpy.mockRestore();
    testApp.seed = await truncateAllTables(testApp.db);
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
    clearAuthUserCache();
  });

  it('a plain member gets 403, no slot row and no DM event', async () => {
    const res = await postNamedSlot(f.eventId, f.memberToken);
    expect({
      status: res.status,
      slots: await slotUsernames(f.eventId),
      dmEvents: createdEmits(emitSpy).length,
    }).toEqual({ status: 403, slots: [], dmEvents: 0 });
  });

  it.each([
    ['event creator', () => f.creatorToken],
    ['admin', () => adminToken],
  ] as const)('the %s adds the named slot', async (_l, token) => {
    const res = await postNamedSlot(f.eventId, token());
    expect({
      status: res.status,
      slots: await slotUsernames(f.eventId),
      dmEvents: createdEmits(emitSpy).length,
    }).toEqual({ status: 201, slots: ['pugtarget'], dmEvents: 1 });
  });

  it('a plain member can still create the event share link (ROK-1621)', async () => {
    const res = await testApp.request
      .post(`/events/${f.eventId}/invite-link`)
      .set('Authorization', `Bearer ${f.memberToken}`);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ inviteCode: expect.any(String) });
  });
});
