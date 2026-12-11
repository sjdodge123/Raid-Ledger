/**
 * ROK-2431: PATCH /events/:id refuses changing the game TO a hidden or banned
 * game (400, code EVENT_GAME_UNAVAILABLE); an event already on such a game
 * stays editable, and a normal game change still passes.
 * ROK-2453: POST /events (no LFG lock-in) refuses a hidden or banned game the
 * same way; the LFG lock-in pin lives in lfg-groups-lock-in.integration.spec.
 */
import { randomUUID } from 'crypto';
import { eq, inArray } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import { createFutureEvent } from './signups.integration.spec-helpers';
import * as schema from '../drizzle/schema';
import { must, nonEmpty } from '../common/testing/narrow';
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

const HOUR = 60 * 60 * 1000;

/** Three weekly nights of one recurrence group, all on `gameId`. */
async function insertSeries(gameId: number): Promise<number[]> {
  const groupId = randomUUID();
  const ids: number[] = [];
  for (const week of [1, 2, 3]) {
    const start = new Date(Date.now() + week * 7 * 24 * HOUR);
    const end = new Date(start.getTime() + 3 * HOUR);
    const [ev] = nonEmpty(
      await testApp.db
        .insert(schema.events)
        .values({
          title: `Series night ${week}`,
          creatorId: testApp.seed.adminUser.id,
          duration: [start, end] as [Date, Date],
          recurrenceGroupId: groupId,
          gameId,
        })
        .returning(),
      `series night ${week}`,
    );
    ids.push(ev.id);
  }
  return ids;
}

function patchSeries(id: number, data: Record<string, unknown>) {
  return testApp.request
    .patch(`/events/${id}/series`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ scope: 'all', data });
}

async function storedGameIds(ids: number[]): Promise<(number | null)[]> {
  const rows = await testApp.db
    .select({ id: schema.events.id, gameId: schema.events.gameId })
    .from(schema.events)
    .where(inArray(schema.events.id, ids));
  return ids.map((id) => rows.find((r) => r.id === id)?.gameId ?? null);
}

describe('PATCH /events/:id/series game change (ROK-2431)', () => {
  it('refuses moving a whole series to a hidden game and changes no occurrence', async () => {
    const home = testApp.seed.game.id;
    const ids = await insertSeries(home);
    const hidden = await insertGame('series-hidden', { hidden: true });
    const res = await patchSeries(nonEmpty(ids, 'ids')[0], { gameId: hidden });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: EVENT_GAME_UNAVAILABLE_CODE });
    expect(await storedGameIds(ids)).toEqual([home, home, home]);
  });

  it('moves every occurrence of a series to a normal game', async () => {
    const ids = await insertSeries(testApp.seed.game.id);
    const target = await insertGame('series-ok');
    const res = await patchSeries(nonEmpty(ids, 'ids')[0], { gameId: target });
    expect(res.status).toBe(200);
    expect(await storedGameIds(ids)).toEqual([target, target, target]);
  });

  it('refuses sending back the anchor game, now hidden, when another occurrence is on a different game, and moves nothing onto it', async () => {
    const home = testApp.seed.game.id;
    const ids = await insertSeries(home);
    const [anchor] = nonEmpty(ids, 'ids');
    const moved = must(ids[2], 'third occurrence');
    const other = await insertGame('series-moved');
    await testApp.db
      .update(schema.events)
      .set({ gameId: other })
      .where(eq(schema.events.id, moved));
    await testApp.db
      .update(schema.games)
      .set({ hidden: true })
      .where(eq(schema.games.id, home));
    const res = await patchSeries(anchor, { title: 'Renamed', gameId: home });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: EVENT_GAME_UNAVAILABLE_CODE });
    expect(await storedGameIds(ids)).toEqual([home, home, other]);
  });

  it('allows a title-only series edit that sends back the shared game, now hidden, and keeps every occurrence on it', async () => {
    const home = testApp.seed.game.id;
    const ids = await insertSeries(home);
    await testApp.db
      .update(schema.games)
      .set({ hidden: true })
      .where(eq(schema.games.id, home));
    const res = await patchSeries(nonEmpty(ids, 'ids')[0], {
      title: 'Renamed',
      gameId: home,
    });
    expect(res.status).toBe(200);
    expect(await storedGameIds(ids)).toEqual([home, home, home]);
  });
});

function postEvent(gameId: number) {
  const start = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  return testApp.request
    .post('/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      title: `ROK-2453 ${randomUUID()}`,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      gameId,
    });
}

async function eventsOnGame(gameId: number): Promise<number> {
  const rows = await testApp.db
    .select({ id: schema.events.id })
    .from(schema.events)
    .where(eq(schema.events.gameId, gameId));
  return rows.length;
}

describe('POST /events game (ROK-2453)', () => {
  it.each([
    ['hidden', { hidden: true }],
    ['banned', { banned: true }],
  ])('refuses a %s game and creates no event', async (label, flags) => {
    const gameId = await insertGame(`create-${label}`, flags);
    const res = await postEvent(gameId);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: EVENT_GAME_UNAVAILABLE_CODE,
      message: `"Game create-${label}" is hidden or banned by an admin, so events can't use it. Pick another game.`,
    });
    expect(await eventsOnGame(gameId)).toBe(0);
  });

  it('creates an event on a visible game', async () => {
    const gameId = await insertGame('create-visible');
    const res = await postEvent(gameId);
    expect(res.status).toBe(201);
    expect(await storedGameId((res.body as { id: number }).id)).toBe(gameId);
  });
});
