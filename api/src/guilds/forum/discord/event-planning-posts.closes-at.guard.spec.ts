/**
 * ROK-2434 finding 1 (unit) — a closing `closes_at` always writes through
 * the plain setter; an opening / extending one goes through the guarded
 * UPDATE that requires the subject to still be on the event-planning path.
 * The race itself is proven against a real DB in the bind-race spec.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql, type SQL } from 'drizzle-orm';
import {
  planningSubjectGuildWhere,
  setPlanningPostClosesAtIfOnPath,
} from './event-planning-posts.closes-at.guard';
import { setPlanningPostClosesAt } from './event-planning-posts.queries';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('./event-planning-posts.queries', () => ({
  ...jest.requireActual<object>('./event-planning-posts.queries'),
  setPlanningPostClosesAt: jest.fn().mockResolvedValue(undefined),
}));

const NOW = new Date('2026-12-08T12:00:00Z');
const setter = jest.mocked(setPlanningPostClosesAt);

function fakeDb(written: number) {
  const returning = jest
    .fn()
    .mockResolvedValue(
      Array.from({ length: written }, (_, i) => ({ id: i + 1 })),
    );
  const where = jest.fn((cond: SQL | undefined) => ({ returning, cond }));
  const set = jest.fn((values: { closesAt: Date | null }) => ({
    where,
    values,
  }));
  const update = jest.fn(() => ({ set }));
  return { db: { update } as unknown as ForumDiscordDb, update, set, where };
}

/** The SQL text of the `n`th `.where(...)` call. */
function whereText(f: ReturnType<typeof fakeDb>, n: number): string {
  const call = f.where.mock.calls[n];
  if (call === undefined) return '';
  const [cond] = call;
  return cond ? new PgDialect().sqlToQuery(cond).sql : '';
}

beforeEach(() => setter.mockClear());

describe('ROK-2434 setPlanningPostClosesAtIfOnPath', () => {
  it.each([
    ['a past value', new Date(NOW.getTime() - 1)],
    ['exactly now', NOW],
  ])('closing (%s) uses the plain setter', async (_, closesAt) => {
    const f = fakeDb(0);
    await expect(
      setPlanningPostClosesAtIfOnPath(f.db, 7, closesAt, NOW),
    ).resolves.toBe(true);
    expect(setter).toHaveBeenCalledWith(f.db, 7, closesAt);
    expect(f.update).not.toHaveBeenCalled();
  });

  it.each([
    ['a future value', new Date(NOW.getTime() + 60_000)],
    ['null (poll / lineup open)', null],
  ])('opening (%s) runs the guarded UPDATE', async (_, closesAt) => {
    const f = fakeDb(1);
    await expect(
      setPlanningPostClosesAtIfOnPath(f.db, 7, closesAt, NOW),
    ).resolves.toBe(true);
    expect(setter).not.toHaveBeenCalled();
    expect(f.set).toHaveBeenNthCalledWith(1, { closesAt });
    expect(whereText(f, 0)).toContain(
      `not exists (select 1 from "hub_forum_discord_bindings"`,
    );
  });

  it('reports false and writes nothing more when the guard matched no row (hub got bound)', async () => {
    const f = fakeDb(0);
    const later = new Date(NOW.getTime() + 60_000);
    await expect(
      setPlanningPostClosesAtIfOnPath(f.db, 7, later, NOW),
    ).resolves.toBe(false);
    expect(f.update).toHaveBeenCalledTimes(1);
  });

  // MINOR-1 (review): a guarded UPDATE whose snapshot predates the binding
  // can still write after the bind hook (EvalPlanQual keeps the sub-select
  // snapshot), so a written opening value is re-checked in a NEW statement.
  it('after an opening write, a second statement closes the post if its hub is no longer on the path', async () => {
    const f = fakeDb(1);
    const later = new Date(NOW.getTime() + 60_000);
    await setPlanningPostClosesAtIfOnPath(f.db, 7, later, NOW);
    expect(f.update).toHaveBeenCalledTimes(2);
    expect(f.set).toHaveBeenNthCalledWith(2, { closesAt: NOW });
    const verify = whereText(f, 1);
    expect(verify).toContain(`not ("events"."guild_id" is null or`);
    expect(verify).toContain(`"event_planning_posts"."closes_at" is null`);
    expect(verify).toContain(`"event_planning_posts"."closes_at" > $`);
    expect(verify).toContain(
      `"event_planning_posts"."discord_deleted_at" is null`,
    );
  });
});

describe('ROK-2434 planningSubjectGuildWhere', () => {
  const text = new PgDialect().sqlToQuery(
    planningSubjectGuildWhere((g) => sql`${g} = 5`),
  ).sql;

  it('tests each subject kind against its own guild column', () => {
    expect(text).toContain(`"event_planning_posts"."subject_kind" = 'event'`);
    expect(text).toContain(`"events"."guild_id" = 5`);
    expect(text).toContain(`"event_planning_posts"."subject_kind" = 'lineup'`);
    expect(text).toContain(`"event_planning_posts"."subject_kind" = 'poll'`);
    expect(text).toContain(`"community_lineups"."guild_id" = 5`);
  });

  it('a poll (match) reaches its hub through its lineup', () => {
    expect(text).toMatch(
      /from "community_lineup_matches" inner join "community_lineups" on "community_lineups"."id" = "community_lineup_matches"."lineup_id"/,
    );
  });
});
