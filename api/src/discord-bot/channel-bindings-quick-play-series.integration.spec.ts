/**
 * ROK-2413 — the admin bindings PATCH never leaves a series-scoped binding with
 * the Quick Play Announcements purpose (real DB, real controller over HTTP
 * with a stubbed bot guild id; same shape as
 * channel-bindings-quick-play.integration.spec.ts).
 *
 * The Quick Play lookup reads only non-series rows, so such a row posts
 * nothing and the series loses its channel. Covers: series → Quick Play is a
 * 400 BINDING_QUICK_PLAY_FORBIDS_SERIES with the row unchanged; non-series →
 * Quick Play still saves; a series row's other purpose changes still save; a
 * legacy Quick Play + series row refuses an edit that keeps the purpose and
 * accepts one that re-purposes it.
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { nonEmpty } from '../common/testing/narrow';
import { DiscordBotClientService } from './discord-bot-client.service';
import { ChannelBindingsService } from './services/channel-bindings.service';

const GUILD = 'rok2413-guild';
const TEXT = 'rok2413-text';
const VOICE = 'rok2413-voice';
const QP = 'quick-play-announcements';
const CODE = 'BINDING_QUICK_PLAY_FORBIDS_SERIES';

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
const gameId = () => testApp.seed.game.id;

/** Raw-insert a binding (the purpose column is a varchar, so any purpose). */
async function insertBinding(o: {
  channelId: string;
  channelType: 'text' | 'voice';
  bindingPurpose: string;
  gameId: number | null;
  recurrenceGroupId: string | null;
}): Promise<typeof cb.$inferSelect> {
  const [row] = nonEmpty(
    await testApp.db
      .insert(cb)
      .values({ guildId: GUILD, config: {}, ...o })
      .returning(),
    'binding',
  );
  return row;
}

const patchBinding = (id: string, body: Record<string, unknown>) =>
  testApp.request
    .patch(`/admin/discord/bindings/${id}`)
    .set({ Authorization: `Bearer ${token}` })
    .send(body);

async function readBack(id: string): Promise<typeof cb.$inferSelect> {
  const [row] = nonEmpty(
    await testApp.db.select().from(cb).where(eq(cb.id, id)),
    'read-back',
  );
  return row;
}

describe('Quick Play Announcements — a series binding is never edited into one (ROK-2413)', () => {
  it('PATCH a series Announcements row to Quick Play → 400 with the code, row unchanged', async () => {
    const seriesId = randomUUID();
    const series = await insertBinding({
      channelId: TEXT,
      channelType: 'text',
      bindingPurpose: 'game-announcements',
      gameId: gameId(),
      recurrenceGroupId: seriesId,
    });

    const res = await patchBinding(series.id, { bindingPurpose: QP });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe(CODE);
    expect(await readBack(series.id)).toMatchObject({
      bindingPurpose: 'game-announcements',
      gameId: gameId(),
      recurrenceGroupId: seriesId,
    });
  });

  it('PATCH a non-series Announcements row to Quick Play → 200', async () => {
    const row = await insertBinding({
      channelId: TEXT,
      channelType: 'text',
      bindingPurpose: 'game-announcements',
      gameId: gameId(),
      recurrenceGroupId: null,
    });

    const res = await patchBinding(row.id, { bindingPurpose: QP });

    expect(res.status).toBe(200);
    expect((await readBack(row.id)).bindingPurpose).toBe(QP);
  });

  it('PATCH a series General Lobby row to Game Voice Monitor → 200 (other purposes unaffected)', async () => {
    const series = await insertBinding({
      channelId: VOICE,
      channelType: 'voice',
      bindingPurpose: 'general-lobby',
      gameId: gameId(),
      recurrenceGroupId: randomUUID(),
    });

    const res = await patchBinding(series.id, {
      bindingPurpose: 'game-voice-monitor',
    });

    expect(res.status).toBe(200);
    expect((await readBack(series.id)).bindingPurpose).toBe(
      'game-voice-monitor',
    );
  });

  it('legacy Quick Play + series row: an edit that keeps the purpose → 400', async () => {
    const legacy = await insertBinding({
      channelId: TEXT,
      channelType: 'text',
      bindingPurpose: QP,
      gameId: gameId(),
      recurrenceGroupId: randomUUID(),
    });

    const res = await patchBinding(legacy.id, { config: {} });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe(CODE);
  });

  it('legacy Quick Play + series row: re-purposing it to Announcements → 200', async () => {
    const legacy = await insertBinding({
      channelId: TEXT,
      channelType: 'text',
      bindingPurpose: QP,
      gameId: gameId(),
      recurrenceGroupId: randomUUID(),
    });

    const res = await patchBinding(legacy.id, {
      bindingPurpose: 'game-announcements',
    });

    expect(res.status).toBe(200);
    expect((await readBack(legacy.id)).bindingPurpose).toBe(
      'game-announcements',
    );
  });
});

describe('Quick Play Announcements — a series binding is never created as one (ROK-2450)', () => {
  const bindQuickPlay = (recurrenceGroupId: string | null) =>
    testApp.app
      .get(ChannelBindingsService)
      .bind(GUILD, TEXT, 'text', QP, gameId(), undefined, recurrenceGroupId);

  it('bind() a Quick Play row tied to a series → 400 with the code, no row written', async () => {
    const err: unknown = await bindQuickPlay(randomUUID()).catch(
      (e: unknown) => e,
    );

    expect(err).toBeInstanceOf(BadRequestException);
    const body = err instanceof BadRequestException ? err.getResponse() : err;
    expect(body).toMatchObject({ code: CODE, field: 'bindingPurpose' });
    expect(
      await testApp.db.select().from(cb).where(eq(cb.channelId, TEXT)),
    ).toEqual([]);
  });

  // Codex P1: the refusal used to run AFTER cleanupSeriesBindings, so the
  // series' existing text binding was deleted and the series left unbound.
  it('bind() a series Quick Play row when the series already has a binding → 400, old binding kept', async () => {
    const series = randomUUID();
    const old = await insertBinding({
      channelId: 'rok2450-old-text',
      channelType: 'text',
      bindingPurpose: 'game-announcements',
      gameId: gameId(),
      recurrenceGroupId: series,
    });

    const err: unknown = await bindQuickPlay(series).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(BadRequestException);
    expect(
      await testApp.db.select().from(cb).where(eq(cb.id, old.id)),
    ).toHaveLength(1);
  });

  it('bind() a non-series Quick Play row → saved', async () => {
    const { binding } = await bindQuickPlay(null);

    expect((await readBack(binding.id)).bindingPurpose).toBe(QP);
  });
});
