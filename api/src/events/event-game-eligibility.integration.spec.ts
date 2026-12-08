/**
 * ROK-2431: PATCH /events/:id refuses changing the game TO a hidden or banned
 * game (400, code EVENT_GAME_UNAVAILABLE); an event already on such a game
 * stays editable, and a normal game change still passes.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import { createFutureEvent } from './signups.integration.spec-helpers';
import * as schema from '../drizzle/schema';
import { nonEmpty } from '../common/testing/narrow';
import { EVENT_GAME_UNAVAILABLE_CODE } from './event-game-eligibility';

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

async function insertGame(
  slug: string,
  flags: { hidden?: boolean; banned?: boolean } = {},
): Promise<number> {
  const [game] = nonEmpty(
    await testApp.db
      .insert(schema.games)
      .values({
        name: `Game ${slug}`,
        slug,
        coverUrl: null,
        igdbId: null,
        ...flags,
      })
      .returning(),
    `game ${slug}`,
  );
  return game.id;
}

function patchEvent(id: number, body: Record<string, unknown>) {
  return testApp.request
    .patch(`/events/${id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send(body);
}

async function storedGameId(id: number): Promise<number | null> {
  const [row] = await testApp.db
    .select({ gameId: schema.events.gameId })
    .from(schema.events)
    .where(eq(schema.events.id, id));
  return row?.gameId ?? null;
}

describe('PATCH /events/:id game change (ROK-2431)', () => {
  it.each([
    ['hidden', { hidden: true }],
    ['banned', { banned: true }],
  ])(
    'refuses a move to a %s game and keeps the old game',
    async (label, flags) => {
      const eventId = await createFutureEvent(testApp, adminToken, {
        gameId: testApp.seed.game.id,
      });
      const target = await insertGame(`target-${label}`, flags);
      const res = await patchEvent(eventId, { gameId: target });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        code: EVENT_GAME_UNAVAILABLE_CODE,
        message: expect.stringContaining(
          `"Game target-${label}" is hidden or banned`,
        ),
      });
      expect(await storedGameId(eventId)).toBe(testApp.seed.game.id);
    },
  );

  it('lets an event already on a hidden game be edited, game unchanged', async () => {
    const eventId = await createFutureEvent(testApp, adminToken, {
      gameId: testApp.seed.game.id,
    });
    await testApp.db
      .update(schema.games)
      .set({ hidden: true })
      .where(eq(schema.games.id, testApp.seed.game.id));
    const res = await patchEvent(eventId, {
      title: 'Renamed',
      gameId: testApp.seed.game.id,
    });
    expect(res.status).toBe(200);
    expect(res.body.title).toBe('Renamed');
    expect(await storedGameId(eventId)).toBe(testApp.seed.game.id);
  });

  it('allows a change to a normal game', async () => {
    const eventId = await createFutureEvent(testApp, adminToken, {
      gameId: testApp.seed.game.id,
    });
    const target = await insertGame('target-ok');
    const res = await patchEvent(eventId, { gameId: target });
    expect(res.status).toBe(200);
    expect(await storedGameId(eventId)).toBe(target);
  });
});
