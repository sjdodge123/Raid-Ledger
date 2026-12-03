/**
 * ROK-2383 #12 — `saveOverrides` writes every cell in one multi-row
 * `INSERT … ON CONFLICT DO UPDATE` per chunk. These pin the behaviour the old
 * one-upsert-per-cell loop had, against a real Postgres:
 * - a (date, hour) sent twice keeps the LAST status (without the dedupe the
 *   batched statement throws "ON CONFLICT DO UPDATE command cannot affect row
 *   a second time");
 * - an existing row is updated through the conflict path, not duplicated;
 * - a save larger than one chunk lands every cell.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { asc, eq } from 'drizzle-orm';
import { GameTimeService } from './game-time.service';
import { OVERRIDE_UPSERT_CHUNK_SIZE } from './game-time-overrides.helpers';
import {
  createMemberAndLogin,
  utcDateOffset,
} from './game-time.integration.spec-helpers';

let testApp: TestApp;
let service: GameTimeService;

beforeAll(async () => {
  testApp = await getTestApp();
  service = testApp.app.get(GameTimeService);
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

function readOverrides(userId: number) {
  return testApp.db
    .select({
      date: schema.gameTimeOverrides.date,
      hour: schema.gameTimeOverrides.hour,
      status: schema.gameTimeOverrides.status,
    })
    .from(schema.gameTimeOverrides)
    .where(eq(schema.gameTimeOverrides.userId, userId))
    .orderBy(
      asc(schema.gameTimeOverrides.date),
      asc(schema.gameTimeOverrides.hour),
    );
}

async function newUser(name: string): Promise<number> {
  const { userId } = await createMemberAndLogin(
    testApp,
    name,
    `${name}@test.local`,
  );
  return userId;
}

describe('GameTimeService.saveOverrides — batched upsert (ROK-2383 #12)', () => {
  it('keeps the last status when one request repeats a (date, hour)', async () => {
    const userId = await newUser('gt_dupe');
    const date = utcDateOffset(2);
    await service.saveOverrides(userId, [
      { date, hour: 10, status: 'blocked' },
      { date, hour: 11, status: 'available' },
      { date, hour: 10, status: 'available' },
    ]);
    expect(await readOverrides(userId)).toEqual([
      { date, hour: 10, status: 'available' },
      { date, hour: 11, status: 'available' },
    ]);
  });

  it('updates an existing cell through the conflict path', async () => {
    const userId = await newUser('gt_conflict');
    const date = utcDateOffset(3);
    await service.saveOverrides(userId, [
      { date, hour: 20, status: 'blocked' },
      { date, hour: 21, status: 'blocked' },
    ]);
    await service.saveOverrides(userId, [
      { date, hour: 20, status: 'available' },
      { date, hour: 22, status: 'blocked' },
    ]);
    expect(await readOverrides(userId)).toEqual([
      { date, hour: 20, status: 'available' },
      { date, hour: 21, status: 'blocked' },
      { date, hour: 22, status: 'blocked' },
    ]);
  });

  it('treats an unpadded and a padded spelling of one day as one cell (last wins)', async () => {
    const userId = await newUser('gt_pad');
    await service.saveOverrides(userId, [
      { date: '2026-12-1', hour: 9, status: 'blocked' },
      { date: '2026-12-01', hour: 9, status: 'available' },
    ]);
    expect(await readOverrides(userId)).toEqual([
      { date: '2026-12-01', hour: 9, status: 'available' },
    ]);
  });

  it('lands every cell of a save larger than one chunk', async () => {
    const userId = await newUser('gt_chunk');
    const days = Math.ceil(OVERRIDE_UPSERT_CHUNK_SIZE / 24) + 1;
    const cells = Array.from({ length: days * 24 }, (_, i) => ({
      date: utcDateOffset(1 + Math.floor(i / 24)),
      hour: i % 24,
      status: 'blocked',
    }));
    expect(cells.length).toBeGreaterThan(OVERRIDE_UPSERT_CHUNK_SIZE);
    await service.saveOverrides(userId, cells);
    expect(await readOverrides(userId)).toHaveLength(cells.length);
  });
});
