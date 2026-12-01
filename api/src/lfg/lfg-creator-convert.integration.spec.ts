/**
 * ROK-2331 — the creator of an event can convert their LFG group into it.
 *
 * `POST /events` signs the creator up; the post-commit `signup.created`
 * listener then clears the creator's hand, so `POST /lfg/:gameId/convert`
 * used to 403 them as a bystander. Operator ruling: a `cleared` hand whose
 * holder is a member (signed up / tentative) of the TARGET event may convert
 * the live group; a cleared hand with no membership is still a 403.
 */
import { and, eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { LfgSignupListener } from './lfg-signup.listener';
import {
  createGame,
  createMembers,
  readIntent,
  type LfgMember,
} from './lfg.integration.spec-helpers';
import { createFutureEvent } from '../events/signups.integration.spec-helpers';

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await getTestApp();
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

async function raiseHand(m: LfgMember, gameId: number): Promise<void> {
  const res = await testApp.request
    .post('/lfg')
    .set('Authorization', `Bearer ${m.token}`)
    .send({ gameId });
  expect(res.status).toBe(201);
}

function convert(m: LfgMember, gameId: number, eventId: number) {
  return testApp.request
    .post(`/lfg/${gameId}/convert`)
    .set('Authorization', `Bearer ${m.token}`)
    .send({ eventId });
}

/**
 * The member creates the event, then the signup listener is replayed and
 * AWAITED so their hand is deterministically `cleared` before the convert.
 */
async function createEventAsMember(
  m: LfgMember,
  gameId: number,
): Promise<number> {
  const eventId = await createFutureEvent(testApp, m.token, { gameId });
  const listener = testApp.app.get(LfgSignupListener);
  await listener.onSignupCreated({
    eventId,
    userId: m.userId,
    action: 'signup_created',
  });
  expect((await readIntent(testApp, m.userId, gameId))?.status).toBe('cleared');
  return eventId;
}

async function statusOf(userId: number, gameId: number): Promise<unknown> {
  return (await readIntent(testApp, userId, gameId))?.status;
}

describe('POST /lfg/:gameId/convert by the event creator (ROK-2331)', () => {
  it('a member who created the event converts the other live members into it', async () => {
    const [a, b, c] = await createMembers(testApp, 'alpha', 'bravo', 'charlie');
    const game = await createGame(testApp, 'Creator Convert Game');
    await raiseHand(a, game.id);
    await raiseHand(b, game.id);
    await raiseHand(c, game.id);
    const eventId = await createEventAsMember(a, game.id);

    const res = await convert(a, game.id, eventId);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ converted: 2 });
    for (const m of [b, c]) {
      const row = await readIntent(testApp, m.userId, game.id);
      expect([row?.status, row?.converted_to_event_id]).toEqual([
        'converted',
        eventId,
      ]);
    }
  });

  it('still 403s a cleared hand whose holder is not a member of the event', async () => {
    const [a, b] = await createMembers(testApp, 'alpha', 'bravo');
    const game = await createGame(testApp, 'Withdrawn Convert Game');
    await raiseHand(a, game.id);
    await raiseHand(b, game.id);
    const withdraw = await testApp.request
      .delete(`/lfg/${game.id}`)
      .set('Authorization', `Bearer ${a.token}`);
    expect(withdraw.status).toBe(204);
    expect(await statusOf(a.userId, game.id)).toBe('cleared');
    const eventId = await createFutureEvent(testApp, adminToken, {
      gameId: game.id,
    });

    const res = await convert(a, game.id, eventId);

    expect(res.status).toBe(403);
    expect(await statusOf(b.userId, game.id)).toBe('active');
  });

  it('403s the creator once they have declined their own event', async () => {
    const [a, b] = await createMembers(testApp, 'alpha', 'bravo');
    const game = await createGame(testApp, 'Declined Convert Game');
    await raiseHand(a, game.id);
    await raiseHand(b, game.id);
    const eventId = await createEventAsMember(a, game.id);
    await testApp.db
      .update(schema.eventSignups)
      .set({ status: 'declined' })
      .where(
        and(
          eq(schema.eventSignups.eventId, eventId),
          eq(schema.eventSignups.userId, a.userId),
        ),
      );

    const res = await convert(a, game.id, eventId);

    expect(res.status).toBe(403);
    expect(await statusOf(b.userId, game.id)).toBe('active');
  });
});
