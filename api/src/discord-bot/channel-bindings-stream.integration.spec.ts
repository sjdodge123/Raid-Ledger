/**
 * ROK-2412 — Stream Announcements binding purpose, admin bindings API over
 * HTTP (real DB, stubbed bot guild id; same shape as
 * channel-bindings-quick-play.integration.spec.ts).
 *
 * TDD: written before the purpose exists. The purpose is a string literal and
 * every body is untyped JSON, so the file compiles against today's code and
 * fails on its own status / code assertions until L1 lands.
 *
 * Covers AC1: (text, stream-announcements, null) binds; a game is refused with
 * BINDING_STREAM_FORBIDS_GAME; voice and forum are refused as the wrong channel
 * type (the copy names Stream Announcements); one stream row per channel
 * (BINDING_SLOT_OCCUPIED); a PATCH flip that keeps a game is refused; DELETE
 * removes the row; E14 — the same channel may also carry game-announcements.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { nonEmpty } from '../common/testing/narrow';
import { DiscordBotClientService } from './discord-bot-client.service';

const GUILD = 'rok2412-guild';
const CH_A = 'rok2412-text-a';
const CH_B = 'rok2412-text-b';
const VOICE = 'rok2412-voice';
const FORUM = 'rok2412-forum';
const STREAM = 'stream-announcements';
const WRONG_TYPE = 'BINDING_PURPOSE_WRONG_CHANNEL_TYPE';

let testApp: TestApp;
let token: string;

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  const client = testApp.app.get(DiscordBotClientService);
  jest.spyOn(client, 'getGuildId').mockReturnValue(GUILD);
  token = await loginAsAdmin(testApp.request, testApp.seed);
});

afterEach(() => {
  jest.restoreAllMocks();
});

const cb = schema.channelBindings;
const auth = () => ({ Authorization: `Bearer ${token}` });
const gameId = () => testApp.seed.game.id;

/** Raw-insert a non-series binding (the column is a varchar, so any purpose). */
async function insertBinding(o: {
  channelId: string;
  bindingPurpose: string;
  gameId: number | null;
}): Promise<typeof cb.$inferSelect> {
  const [row] = nonEmpty(
    await testApp.db
      .insert(cb)
      .values({
        guildId: GUILD,
        channelId: o.channelId,
        channelType: 'text',
        bindingPurpose: o.bindingPurpose,
        gameId: o.gameId,
        recurrenceGroupId: null,
        config: {},
      })
      .returning(),
    'binding',
  );
  return row;
}

const rowsOn = (channelId: string) =>
  testApp.db.select().from(cb).where(eq(cb.channelId, channelId));

async function postBinding(body: Record<string, unknown>) {
  const res = await testApp.request
    .post('/admin/discord/bindings')
    .set(auth())
    .send(body);
  return { status: res.status, body: res.body as Record<string, unknown> };
}

async function patchBinding(id: string, body: Record<string, unknown>) {
  const res = await testApp.request
    .patch(`/admin/discord/bindings/${id}`)
    .set(auth())
    .send(body);
  return { status: res.status, body: res.body as Record<string, unknown> };
}

describe('Stream Announcements — create (ROK-2412 AC1)', () => {
  it('text + stream-announcements + no game → 201 and one (text, stream, null) row', async () => {
    const res = await postBinding({
      channelId: CH_A,
      channelType: 'text',
      bindingPurpose: STREAM,
      gameId: null,
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      channelId: CH_A,
      channelType: 'text',
      bindingPurpose: STREAM,
      gameId: null,
    });
    const [row] = nonEmpty(await rowsOn(CH_A), 'stream row');
    expect(row).toMatchObject({
      channelType: 'text',
      bindingPurpose: STREAM,
      gameId: null,
      recurrenceGroupId: null,
    });
  });

  it('with a gameId → 400 BINDING_STREAM_FORBIDS_GAME on gameId and no row', async () => {
    const res = await postBinding({
      channelId: CH_A,
      channelType: 'text',
      bindingPurpose: STREAM,
      gameId: gameId(),
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BINDING_STREAM_FORBIDS_GAME');
    expect(res.body.field).toBe('gameId');
    expect(await rowsOn(CH_A)).toHaveLength(0);
  });
});

describe('Stream Announcements — wrong channel type (ROK-2412 AC1)', () => {
  it('on a voice channel → 400 wrong channel type whose copy names Stream Announcements', async () => {
    const res = await postBinding({
      channelId: VOICE,
      channelType: 'voice',
      bindingPurpose: STREAM,
      gameId: null,
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe(WRONG_TYPE);
    const errors = Array.isArray(res.body.errors) ? res.body.errors : [];
    expect(String(errors[0])).toContain('Stream Announcements');
    expect(await rowsOn(VOICE)).toHaveLength(0);
  });

  it('on a forum channel → 400 wrong channel type and no row', async () => {
    const res = await postBinding({
      channelId: FORUM,
      channelType: 'forum',
      bindingPurpose: STREAM,
      gameId: null,
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe(WRONG_TYPE);
    expect(await rowsOn(FORUM)).toHaveLength(0);
  });
});

describe('Stream Announcements — shares a channel (ROK-2412 E14)', () => {
  it('E14: a channel holding game-announcements may also carry stream-announcements', async () => {
    const ann = await insertBinding({
      channelId: CH_A,
      bindingPurpose: 'game-announcements',
      gameId: gameId(),
    });

    const res = await postBinding({
      channelId: CH_A,
      channelType: 'text',
      bindingPurpose: STREAM,
      gameId: null,
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ bindingPurpose: STREAM });
    const purposes = (await rowsOn(CH_A)).map((r) => r.bindingPurpose).sort();
    expect(purposes).toEqual(['game-announcements', STREAM]);
    const annAfter = (await rowsOn(CH_A)).find((r) => r.id === ann.id);
    expect(annAfter?.gameId).toBe(gameId());
  });
});

describe('Stream Announcements — edit and remove (ROK-2412 AC1)', () => {
  it('a second stream row on the same channel → 409 BINDING_SLOT_OCCUPIED', async () => {
    const stream = await insertBinding({
      channelId: CH_A,
      bindingPurpose: STREAM,
      gameId: null,
    });
    const other = await insertBinding({
      channelId: CH_A,
      bindingPurpose: 'game-announcements',
      gameId: null,
    });

    const res = await patchBinding(other.id, { bindingPurpose: STREAM });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('BINDING_SLOT_OCCUPIED');
    const rows = await rowsOn(CH_A);
    expect(rows.filter((r) => r.bindingPurpose === STREAM)).toEqual([
      expect.objectContaining({ id: stream.id }),
    ]);
  });

  it('PATCH a game-announcements row that still has a game to stream → 400, row unchanged', async () => {
    const ann = await insertBinding({
      channelId: CH_B,
      bindingPurpose: 'game-announcements',
      gameId: gameId(),
    });

    const res = await patchBinding(ann.id, { bindingPurpose: STREAM });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BINDING_STREAM_FORBIDS_GAME');
    const [after] = nonEmpty(await rowsOn(CH_B), 'ann read-back');
    expect(after).toMatchObject({
      bindingPurpose: 'game-announcements',
      gameId: gameId(),
    });
  });
});

describe('Stream Announcements — flip and remove (ROK-2412 AC1)', () => {
  it('PATCH game-announcements → stream with gameId: null in the same body → 200', async () => {
    const ann = await insertBinding({
      channelId: CH_B,
      bindingPurpose: 'game-announcements',
      gameId: gameId(),
    });

    const res = await patchBinding(ann.id, {
      bindingPurpose: STREAM,
      gameId: null,
    });

    expect(res.status).toBe(200);
    const [after] = nonEmpty(await rowsOn(CH_B), 'flipped read-back');
    expect(after).toMatchObject({ bindingPurpose: STREAM, gameId: null });
  });

  it('a stream binding created over HTTP is removed by DELETE', async () => {
    const created = await postBinding({
      channelId: CH_A,
      channelType: 'text',
      bindingPurpose: STREAM,
      gameId: null,
    });
    expect(created.status).toBe(201);
    const [row] = nonEmpty(await rowsOn(CH_A), 'created row');

    const del = await testApp.request
      .delete(`/admin/discord/bindings/${row.id}`)
      .set(auth());

    // As built the route answers 204 No Content (channel-bindings.controller.ts @Delete).
    expect(del.status).toBe(204);
    expect(await rowsOn(CH_A)).toHaveLength(0);
  });
});
