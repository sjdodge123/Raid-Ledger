/**
 * ROK-2422 (backlog L4506) — the in-memory unfixable thread-id memory is
 * bounded: past the cap the oldest id is forgotten, and every id still
 * remembered keeps being excluded from the next pass's target SQL.
 */
import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { createDrizzleMock } from '../../../common/testing/drizzle-mock';
import type { EventForumStarterCards } from '../../../discord-bot/services/event-forum-starter.cards';
import { EMBED_STATES } from '../../../discord-bot/discord-bot.constants';
import {
  ForumStarterBackfill,
  rememberBounded,
  STARTER_BACKFILL_CAP,
  UNFIXABLE_MEMORY_CAP,
} from './forum-starter.backfill';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

describe('ROK-2422 rememberBounded', () => {
  it('never grows past the cap and forgets the oldest first', () => {
    const set = new Set<string>();
    for (let i = 0; i < 5; i += 1) rememberBounded(set, `t-${i}`, 3);
    expect([...set]).toEqual(['t-2', 't-3', 't-4']);
  });

  it('re-remembering an id refreshes it instead of duplicating it', () => {
    const set = new Set<string>(['a', 'b', 'c']);
    rememberBounded(set, 'a', 3);
    rememberBounded(set, 'd', 3);
    expect([...set]).toEqual(['c', 'a', 'd']);
  });
});

function goneBackfill(db: ReturnType<typeof createDrizzleMock>) {
  const cards = {
    build: jest.fn().mockResolvedValue({
      embeds: [],
      components: [],
      state: EMBED_STATES.POSTED,
    }),
    record: jest.fn().mockResolvedValue(undefined),
  };
  const editor = { editStarter: jest.fn().mockResolvedValue('gone') };
  return new ForumStarterBackfill(
    db as unknown as ForumDiscordDb,
    cards as unknown as EventForumStarterCards,
    editor,
  );
}

/** Queue `passes` full batches of gone posts, event ids 1..passes*CAP. */
function queueGoneBatches(
  db: ReturnType<typeof createDrizzleMock>,
  passes: number,
): void {
  for (let p = 0; p < passes; p += 1) {
    const batch = Array.from({ length: STARTER_BACKFILL_CAP }, (_, i) => {
      const n = p * STARTER_BACKFILL_CAP + i + 1;
      return { eventId: n, discordThreadId: `thread-${n}` };
    });
    db.limit.mockResolvedValueOnce(batch).mockResolvedValueOnce([]);
  }
}

/** The event-id params the next pass's first target WHERE carries. */
function firstWhereParams(db: ReturnType<typeof createDrizzleMock>) {
  const [first] = db.where.mock.calls.map((c: unknown[]) => c[0]);
  if (!(first instanceof SQL)) throw new Error('no target WHERE rendered');
  return new PgDialect().sqlToQuery(first).params;
}

describe('ROK-2422 ForumStarterBackfill — resume cursor (review MINOR 1)', () => {
  it('with the memory full, the next connect resumes past the last full pass', async () => {
    const passes = Math.ceil(UNFIXABLE_MEMORY_CAP / STARTER_BACKFILL_CAP);
    const total = passes * STARTER_BACKFILL_CAP;
    const db = createDrizzleMock();
    queueGoneBatches(db, passes);
    const svc = goneBackfill(db);
    for (let p = 0; p < passes; p += 1) await svc.onConnected();
    db.where.mockClear();
    db.limit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await svc.onConnected();
    expect(firstWhereParams(db)).toContain(total - 1);
    db.where.mockClear();
    db.limit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await svc.onConnected();
    expect(firstWhereParams(db)).toContain(0);
  });

  it('with the memory not full, every connect starts from the first event', async () => {
    const db = createDrizzleMock();
    queueGoneBatches(db, 1);
    const svc = goneBackfill(db);
    await svc.onConnected();
    db.where.mockClear();
    db.limit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await svc.onConnected();
    expect(firstWhereParams(db)).toContain(0);
    expect(firstWhereParams(db)).not.toContain(STARTER_BACKFILL_CAP - 1);
  });
});

describe('ROK-2422 ForumStarterBackfill — bounded unfixable memory', () => {
  it(`gone posts past ${UNFIXABLE_MEMORY_CAP} stay capped; a remembered id is still excluded`, async () => {
    // Each pass sees at most STARTER_BACKFILL_CAP fresh gone posts.
    const passes = Math.ceil(UNFIXABLE_MEMORY_CAP / STARTER_BACKFILL_CAP) + 1;
    const total = passes * STARTER_BACKFILL_CAP;
    const db = createDrizzleMock();
    for (let p = 0; p < passes; p += 1) {
      const batch = Array.from({ length: STARTER_BACKFILL_CAP }, (_, i) => {
        const n = p * STARTER_BACKFILL_CAP + i + 1;
        return { eventId: n, discordThreadId: `thread-${n}` };
      });
      db.limit.mockResolvedValueOnce(batch).mockResolvedValueOnce([]);
    }
    const cards = {
      build: jest.fn().mockResolvedValue({
        embeds: [],
        components: [],
        state: EMBED_STATES.POSTED,
      }),
      record: jest.fn().mockResolvedValue(undefined),
    };
    const editor = { editStarter: jest.fn().mockResolvedValue('gone') };
    const svc = new ForumStarterBackfill(
      db as unknown as ForumDiscordDb,
      cards as unknown as EventForumStarterCards,
      editor,
    );
    for (let p = 0; p < passes; p += 1) await svc.run();
    db.where.mockClear();
    db.limit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await svc.run();
    const [first] = db.where.mock.calls.map((c: unknown[]) => c[0]);
    if (!(first instanceof SQL)) throw new Error('no target WHERE rendered');
    const { params } = new PgDialect().sqlToQuery(first);
    const threads = params.filter((p) => String(p).startsWith('thread-'));
    expect(threads).toHaveLength(UNFIXABLE_MEMORY_CAP);
    expect(threads).toContain(`thread-${total}`);
    expect(threads).not.toContain('thread-1');
  });
});
