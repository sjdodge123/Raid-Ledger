/**
 * ROK-2449 — `/ad-hoc` `subscribe` joins an `event:<id>` room only when the
 * REST event read (`GET /events/:id`) would return that event, on real DB
 * data. The gateway is the app's own instance; the socket is a stand-in whose
 * `join` is recorded (the handshake itself is covered by
 * `auth/socket-auth.handshake.spec.ts`). Each case asserts the REST status
 * and the room outcome side by side, so the two rules cannot drift apart.
 */
import { eq } from 'drizzle-orm';
import type { Socket } from 'socket.io';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import { nonEmpty } from '../common/testing/narrow';
import * as schema from '../drizzle/schema';
import { AdHocEventsGateway } from './ad-hoc-events.gateway';

let testApp: TestApp;
let gateway: AdHocEventsGateway;

beforeAll(async () => {
  testApp = await getTestApp();
  gateway = testApp.app.get(AdHocEventsGateway);
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

async function createAdHocEvent(
  overrides: Partial<typeof schema.events.$inferInsert> = {},
): Promise<number> {
  const now = new Date();
  const rows = await testApp.db
    .insert(schema.events)
    .values({
      title: 'ROK-2449 subscribe',
      creatorId: testApp.seed.adminUser.id,
      duration: [now, new Date(now.getTime() + 3_600_000)] as [Date, Date],
      isAdHoc: true,
      adHocStatus: 'live',
      ...overrides,
    })
    .returning();
  return nonEmpty(rows, 'ad-hoc event')[0].id;
}

/** Subscribe a stand-in socket; returns the rooms it was put in. */
async function subscribe(data: unknown): Promise<string[]> {
  const join = jest.fn<Promise<void>, [string]>().mockResolvedValue();
  const client = {
    id: 'rok-2449',
    connected: true,
    join,
  } as unknown as Socket;
  await gateway.handleSubscribe(client, data);
  return join.mock.calls.map(([room]) => room);
}

async function restStatus(eventId: number): Promise<number> {
  const res = await testApp.request.get(`/events/${eventId}`);
  return res.status;
}

describe('/ad-hoc subscribe follows the REST event read (ROK-2449)', () => {
  it('joins the room of an event GET /events/:id returns', async () => {
    const eventId = await createAdHocEvent();
    expect(await restStatus(eventId)).toBe(200);
    expect(await subscribe({ eventId })).toEqual([`event:${eventId}`]);
  });

  it('joins a cancelled event, which REST still returns', async () => {
    const eventId = await createAdHocEvent({ cancelledAt: new Date() });
    expect(await restStatus(eventId)).toBe(200);
    expect(await subscribe({ eventId })).toEqual([`event:${eventId}`]);
  });

  it('refuses a deleted event id, which REST answers 404', async () => {
    const eventId = await createAdHocEvent();
    await testApp.db.delete(schema.events).where(eq(schema.events.id, eventId));
    expect(await restStatus(eventId)).toBe(404);
    expect(await subscribe({ eventId })).toEqual([]);
  });

  it('refuses a never-issued id and a malformed one the same way', async () => {
    const eventId = await createAdHocEvent();
    const unknownId = eventId + 1000;
    expect(await restStatus(unknownId)).toBe(404);
    expect(await subscribe({ eventId: unknownId })).toEqual([]);
    expect(await subscribe({ eventId: String(eventId) })).toEqual([]);
    expect(await subscribe({})).toEqual([]);
  });
});
