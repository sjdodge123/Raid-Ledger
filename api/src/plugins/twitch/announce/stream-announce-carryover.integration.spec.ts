/**
 * ROK-2415 (AC6) — the one-time boot carry-over of legacy
 * `stream-announcements` binding rows into the Stream Announcements Channel
 * setting. Calls `StreamAnnounceCarryOverService.onApplicationBootstrap()`
 * directly against a real DB (the app already booted once in `getTestApp()`;
 * `truncateAllTables()` gives every case a clean slate).
 *
 * TDD: the service and the channel helpers do not exist yet (fails by
 * construction). Import paths follow the spec's Files Affected table.
 *
 * Lifecycle per TESTING.md: `getTestApp()` once, `truncateAllTables()` in
 * `beforeEach`, no `afterAll` truncate.
 */
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { truncateAllTables } from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { SettingsService } from '../../../settings/settings.service';
import { StreamAnnounceCarryOverService } from './stream-announce-carryover.service';
import {
  getStreamAnnounceChannel,
  setStreamAnnounceChannel,
} from './stream-announce-channel.helpers';

const GUILD = 'rok2415-carry-guild';
const STREAM = 'stream-announcements';
const CH_A = '111111111111111111';
const CH_B = '222222222222222222';
const CH_X = '333333333333333333';
const cb = schema.channelBindings;

let testApp: TestApp;
let settings: SettingsService;
let service: StreamAnnounceCarryOverService;

async function insertRow(o: {
  channelId: string;
  purpose?: string;
  createdAt: Date;
  archived?: boolean;
  gameId?: number;
  guildId?: string;
}): Promise<string> {
  const [r] = nonEmpty(
    await testApp.db
      .insert(cb)
      .values({
        guildId: o.guildId ?? GUILD,
        channelId: o.channelId,
        channelType: 'text',
        bindingPurpose: o.purpose ?? STREAM,
        gameId: o.gameId ?? null,
        recurrenceGroupId: null,
        config: {},
        createdAt: o.createdAt,
        ...(o.archived && { lifecycleState: 'archived', autoManaged: true }),
      })
      .returning({ id: cb.id }),
    'binding',
  );
  return r.id;
}

const streamRows = () =>
  testApp.db.select().from(cb).where(eq(cb.bindingPurpose, STREAM));
const channel = () => getStreamAnnounceChannel(settings);
const run = () => service.onApplicationBootstrap();

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  settings = testApp.app.get(SettingsService);
  service = testApp.app.get(StreamAnnounceCarryOverService);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('StreamAnnounceCarryOverService.onApplicationBootstrap (ROK-2415)', () => {
  it('(a) two stream rows, setting unset → setting = the older row, no stream rows left', async () => {
    await insertRow({
      channelId: CH_B,
      createdAt: new Date('2026-12-02T00:00:00Z'),
    });
    await insertRow({
      channelId: CH_A,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });
    expect(await channel()).toBeNull();

    await run();

    expect(await channel()).toBe(CH_A);
    expect(await streamRows()).toHaveLength(0);
  });

  it('(b) setting preset → kept, rows deleted', async () => {
    await setStreamAnnounceChannel(settings, CH_X);
    await insertRow({
      channelId: CH_A,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });

    await run();

    expect(await channel()).toBe(CH_X);
    expect(await streamRows()).toHaveLength(0);
  });

  it('(c) only an archived row → setting stays unset, row deleted', async () => {
    await insertRow({
      channelId: CH_A,
      createdAt: new Date('2026-12-01T00:00:00Z'),
      archived: true,
    });

    await run();

    expect(await channel()).toBeNull();
    expect(await streamRows()).toHaveLength(0);
  });

  it('(h) qualifying rows in two guilds → setting stays unset (no cross-guild guess), rows deleted', async () => {
    await insertRow({
      channelId: CH_A,
      createdAt: new Date('2026-12-01T00:00:00Z'),
      guildId: 'rok2415-old-guild',
    });
    await insertRow({
      channelId: CH_B,
      createdAt: new Date('2026-12-02T00:00:00Z'),
    });

    await run();

    expect(await channel()).toBeNull();
    expect(await streamRows()).toHaveLength(0);
  });

  it('(d) no stream rows → setting and other rows untouched', async () => {
    await setStreamAnnounceChannel(settings, CH_X);
    await insertRow({
      channelId: CH_B,
      purpose: 'game-announcements',
      gameId: testApp.seed.game.id,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });

    await run();

    expect(await channel()).toBe(CH_X);
    expect(await testApp.db.select().from(cb)).toHaveLength(1);
  });

  it('(e) a second run changes nothing', async () => {
    await insertRow({
      channelId: CH_A,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });
    await run();
    expect(await channel()).toBe(CH_A);

    await run();

    expect(await channel()).toBe(CH_A);
    expect(await streamRows()).toHaveLength(0);
  });

  it('(f) rows of other purposes survive', async () => {
    const keep = await insertRow({
      channelId: CH_B,
      purpose: 'game-announcements',
      gameId: testApp.seed.game.id,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });
    await insertRow({
      channelId: CH_A,
      createdAt: new Date('2026-12-02T00:00:00Z'),
    });

    await run();

    expect(await channel()).toBe(CH_A);
    const left = await testApp.db.select({ id: cb.id }).from(cb);
    expect(left).toEqual([{ id: keep }]);
  });

  it('(g) a DB error → resolves, logs an error, leaves the rows for the next boot', async () => {
    await insertRow({
      channelId: CH_A,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });
    const db = testApp.app.get<PostgresJsDatabase<typeof schema>>(
      DrizzleAsyncProvider,
      { strict: false },
    );
    const boom = () => {
      throw new Error('carry-over db down');
    };
    jest.spyOn(db, 'select').mockImplementation(boom);
    jest.spyOn(db, 'delete').mockImplementation(boom);
    jest.spyOn(db, 'execute').mockImplementation(boom);
    const errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(run()).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalled();
    jest.restoreAllMocks();
    expect(await streamRows()).toHaveLength(1);
  });
});
