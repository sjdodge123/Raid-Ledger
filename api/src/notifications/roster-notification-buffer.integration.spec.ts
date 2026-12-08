/**
 * ROK-2433 (backlog L4708) — the buffer's current-assignment lookup keeps
 * the roster row inside the buffered event. Joined on signup id alone, a
 * legacy row another event holds for the same signup (pre-ROK-2141) passed
 * for the user's current role, so a "player left" flush became a role change.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { nonEmpty } from '../common/testing/narrow';
import {
  RosterNotificationBufferService,
  type BufferedRosterAction,
} from './roster-notification-buffer.service';

const START = new Date('2099-03-01T20:00:00.000Z');
const END = new Date('2099-03-01T22:00:00.000Z');

function describeBufferLookup() {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await getTestApp();
  });

  afterEach(async () => {
    testApp.seed = await truncateAllTables(testApp.db);
  });

  async function createEvent(title: string): Promise<number> {
    const [event] = nonEmpty(
      await testApp.db
        .insert(schema.events)
        .values({
          title,
          creatorId: testApp.seed.adminUser.id,
          duration: [START, END] as [Date, Date],
          gameId: testApp.seed.game.id,
        })
        .returning({ id: schema.events.id }),
      title,
    );
    return event.id;
  }

  function lookup(action: BufferedRosterAction) {
    const service = testApp.app.get(RosterNotificationBufferService);
    return service['lookupCurrentAssignment'](action);
  }

  it('ignores a roster row another event holds for the same signup', async () => {
    const eventId = await createEvent('Buffered event');
    const otherId = await createEvent('Other event');
    const userId = testApp.seed.adminUser.id;
    const [signup] = nonEmpty(
      await testApp.db
        .insert(schema.eventSignups)
        .values({ eventId, userId })
        .returning({ id: schema.eventSignups.id }),
      'signup',
    );
    // The user left this event's roster; only the OTHER event's legacy row
    // for the same signup remains.
    await testApp.db.insert(schema.rosterAssignments).values({
      eventId: otherId,
      signupId: signup.id,
      role: 'tank',
      position: 1,
    });

    const rows = await lookup({
      organizerId: userId,
      eventId,
      eventTitle: 'Buffered event',
      userId,
      displayName: 'Admin',
      vacatedRole: 'healer',
    });

    expect(rows).toEqual([]);
  });

  it('still returns the role the signup holds in the buffered event', async () => {
    const eventId = await createEvent('Buffered event');
    const userId = testApp.seed.adminUser.id;
    const [signup] = nonEmpty(
      await testApp.db
        .insert(schema.eventSignups)
        .values({ eventId, userId })
        .returning({ id: schema.eventSignups.id }),
      'signup',
    );
    await testApp.db.insert(schema.rosterAssignments).values({
      eventId,
      signupId: signup.id,
      role: 'dps',
      position: 1,
    });

    const rows = await lookup({
      organizerId: userId,
      eventId,
      eventTitle: 'Buffered event',
      userId,
      displayName: 'Admin',
      vacatedRole: 'healer',
    });

    expect(rows).toEqual([{ role: 'dps' }]);
  });
}

describe('RosterNotificationBufferService lookup scope (ROK-2433)', () =>
  describeBufferLookup());
