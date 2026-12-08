/**
 * TDB L4714 (ROK-2406) — a reschedule's confirmation reset leaves a
 * roached-out signup alone, as it does a declined or departed one. Flipping it
 * to `signed_up` kept a stale `roachedOutAt`, gave it no roster slot and hid it
 * from the reschedule DM's re-signup path (`needsResignup`).
 * ROK-2417: a tentative signup stays tentative too (only reconfirmation resets).
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import { nonEmpty } from '../common/testing/narrow';
import * as schema from '../drizzle/schema';
import { resetSignupConfirmations } from './event-lifecycle.helpers';
import type { ResetSignalEmitter } from './signup-confirmations-reset.signal';
import { createFutureEvent } from './signups.integration.spec-helpers';

let testApp: TestApp;
let adminToken: string;

const ROACHED_AT = new Date('2026-11-01T18:00:00Z');

/** A stub emitter: the reset signals are not under test here. */
function stubEmitter(): ResetSignalEmitter {
  return { emit: jest.fn(), emitAsync: jest.fn().mockResolvedValue([]) };
}

async function insertMember(name: string): Promise<number> {
  const [user] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `local:${name}`, username: name, role: 'member' })
      .returning(),
    `user ${name}`,
  );
  return user.id;
}

async function insertSignup(
  eventId: number,
  userId: number,
  values: Partial<typeof schema.eventSignups.$inferInsert>,
): Promise<number> {
  const [row] = nonEmpty(
    await testApp.db
      .insert(schema.eventSignups)
      .values({ eventId, userId, confirmationStatus: 'confirmed', ...values })
      .returning(),
    'signup',
  );
  return row.id;
}

async function readSignup(id: number) {
  const [row] = nonEmpty(
    await testApp.db
      .select()
      .from(schema.eventSignups)
      .where(eq(schema.eventSignups.id, id)),
    `signup ${id}`,
  );
  return row;
}

async function seedSignups(eventId: number) {
  const active = await insertSignup(eventId, await insertMember('active'), {
    status: 'signed_up',
  });
  const roached = await insertSignup(eventId, await insertMember('roached'), {
    status: 'roached_out',
    roachedOutAt: ROACHED_AT,
  });
  const declined = await insertSignup(eventId, await insertMember('nope'), {
    status: 'declined',
  });
  const tentative = await insertSignup(eventId, await insertMember('maybe'), {
    status: 'tentative',
  });
  return { active, roached, declined, tentative };
}

describe('reschedule confirmation reset (integration, ROK-2406)', () => {
  beforeAll(async () => {
    testApp = await getTestApp();
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  });

  afterEach(async () => {
    testApp.seed = await truncateAllTables(testApp.db);
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  });

  it('leaves a roached-out signup roached out, with its roachedOutAt', async () => {
    const eventId = await createFutureEvent(testApp, adminToken);
    const ids = await seedSignups(eventId);
    await resetSignupConfirmations(testApp.db, eventId, null, stubEmitter());
    const roached = await readSignup(ids.roached);
    expect(roached.status).toBe('roached_out');
    expect(roached.roachedOutAt).toEqual(ROACHED_AT);
    expect(roached.confirmationStatus).toBe('confirmed');
  });

  it('still resets an active signup to pending and skips a declined one', async () => {
    const eventId = await createFutureEvent(testApp, adminToken);
    const ids = await seedSignups(eventId);
    await resetSignupConfirmations(testApp.db, eventId, null, stubEmitter());
    const active = await readSignup(ids.active);
    expect(active.status).toBe('signed_up');
    expect(active.confirmationStatus).toBe('pending');
    const declined = await readSignup(ids.declined);
    expect(declined.status).toBe('declined');
    expect(declined.confirmationStatus).toBe('confirmed');
  });

  it('ROK-2417: keeps a tentative signup tentative, asking it to reconfirm', async () => {
    const eventId = await createFutureEvent(testApp, adminToken);
    const ids = await seedSignups(eventId);
    await resetSignupConfirmations(testApp.db, eventId, null, stubEmitter());
    const tentative = await readSignup(ids.tentative);
    expect(tentative.status).toBe('tentative');
    expect(tentative.confirmationStatus).toBe('pending');
    const active = await readSignup(ids.active);
    expect(active.status).toBe('signed_up');
    expect(active.confirmationStatus).toBe('pending');
  });
});
