/**
 * ROK-2419 — a hub event, poll or lineup whose hub has NO bound forum posts
 * in event-planning like a non-hub one (operator ruling 2026-12-07), against
 * a real database. A bound hub keeps its own route; a hidden or archived hub
 * never posts there (F1, also before the catch-up's LIMIT); a subject that
 * goes fallback → bound → unbound reopens its SAME registry row (F3).
 * Discord is spied on and the resolver is pinned to a fresh forum row per
 * test, as in the S4a / S10 specs.
 */
import { randomBytes } from 'crypto';
import { and, eq } from 'drizzle-orm';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import { newHub } from '../../posts/hub-posts.test-fixtures';
import { WRITE_GRACE_MS } from '../event-discussion/event-discussion.sync';
import {
  bootDiscussion,
  type DiscussionCtx,
} from '../event-discussion/event-discussion.test-fixtures';
import { EventPlanningForumResolver } from './event-planning-forum.resolver';
import { EventPlanningPostsGateway } from './event-planning-posts.discord';
import { dueRegistryLockChanges } from './event-planning-posts.lock';
import { findVotingLineupsWithoutPlanningPost } from './event-planning-posts.queries';
import { EventPlanningPostsService } from './event-planning-posts.service';
import { EventPlanningSubjectPosts } from './event-planning-posts.subjects';
import {
  EVENT_TAG_NAME,
  LINEUP_TAG_NAME,
  POLL_TAG_NAME,
} from './hub-forum-discord-decor';
import { resolvePingThread } from './hub-forum-discord-signup-pings.target';
import {
  FAKE_DISCORD_GUILD,
  snowflake,
  stubForumGateway,
  type FakeDiscord,
} from './hub-forum-discord.test-fixtures';

const HOUR = 3_600_000;
type Kind = 'event' | 'poll' | 'lineup';

let ctx: DiscussionCtx;
let events: EventPlanningPostsService;
let subjects: EventPlanningSubjectPosts;
let fake: FakeDiscord;
let channelId: string;
let forumId: number;
let createPost: jest.SpyInstance;
let seq = 0;

const app = () => ctx.posts.testApp.app;
const db = () => ctx.posts.testApp.db;

function stubPlanning(): jest.SpyInstance {
  const gw = app().get(EventPlanningPostsGateway);
  jest.spyOn(gw, 'isOnline').mockReturnValue(true);
  jest.spyOn(gw, 'renameThread').mockResolvedValue('ok');
  jest.spyOn(gw, 'deleteThread').mockResolvedValue('ok');
  return jest
    .spyOn(gw, 'createPost')
    .mockImplementation(() => Promise.resolve(snowflake()));
}

/** Pin the resolver to a fresh forum row (`none` = no forum resolves). */
async function pinForum(none = false): Promise<void> {
  channelId = fake.put({ tags: [] }).id;
  const [f] = nonEmpty(
    await db()
      .insert(schema.hubForumDiscordForums)
      .values({ discordGuildId: FAKE_DISCORD_GUILD, channelId })
      .returning(),
    'forum',
  );
  forumId = f.id;
  const forum = none
    ? null
    : { forumId: f.id, channelId, managed: true, webhookId: null };
  jest
    .spyOn(app().get(EventPlanningForumResolver), 'resolve')
    .mockResolvedValue({ forum, candidates: [], warning: null });
}

async function bind(guildId: number): Promise<void> {
  const at = new Date();
  await db()
    .insert(schema.hubForumDiscordBindings)
    .values({ guildId, forumId, tagId: null, ackAt: at, boundAt: at });
}

async function unbind(guildId: number): Promise<void> {
  const b = schema.hubForumDiscordBindings;
  await db().delete(b).where(eq(b.guildId, guildId));
}

/** An unbound hub, hidden by an admin (ROK-1831). */
async function hiddenHub(): Promise<number> {
  const guildId = await newHub(ctx.posts);
  await db()
    .update(schema.guilds)
    .set({ hiddenAt: new Date() })
    .where(eq(schema.guilds.id, guildId));
  return guildId;
}

/** An unbound community hub that was archived (ROK-1870). */
async function archivedHub(): Promise<number> {
  const guildId = await newHub(ctx.posts);
  await db()
    .update(schema.guilds)
    .set({ kind: 'game_community', status: 'archived' })
    .where(eq(schema.guilds.id, guildId));
  return guildId;
}

async function newEvent(guildId: number | null): Promise<number> {
  const end = new Date(Date.now() + 2 * HOUR);
  const [e] = nonEmpty(
    await db()
      .insert(schema.events)
      .values({
        title: 'Onyxia',
        creatorId: ctx.ids.creator,
        gameId: ctx.posts.testApp.seed.game.id,
        guildId,
        duration: [new Date(end.getTime() - 2 * HOUR), end] as [Date, Date],
      })
      .returning(),
    'event',
  );
  return e.id;
}

async function eventEnd(eventId: number): Promise<number> {
  const e = schema.events;
  const [row] = nonEmpty(
    await db().select().from(e).where(eq(e.id, eventId)),
    'event',
  );
  return row.duration[1].getTime();
}

interface LineupOver {
  guildId?: number;
  visibility?: 'public' | 'private';
  standalone?: boolean;
  status?: 'building' | 'voting' | 'decided';
}

async function newLineup(over: LineupOver = {}): Promise<number> {
  seq += 1;
  const [l] = nonEmpty(
    await db()
      .insert(schema.communityLineups)
      .values({
        title: `Unbound hub subject ${seq}`,
        phaseDurationOverride:
          over.standalone === false ? null : { standalone: true },
        status: over.status ?? 'decided',
        visibility: over.visibility ?? 'public',
        createdBy: ctx.ids.creator,
        guildId: over.guildId ?? null,
        publicSlug: randomBytes(8).toString('hex'),
      })
      .returning(),
    'lineup',
  );
  return l.id;
}

/** A voting (non-carrier) lineup tagged to `guildId`. */
const votingLineup = (guildId: number, over: LineupOver = {}) =>
  newLineup({ standalone: false, status: 'voting', guildId, ...over });

/** A standalone poll (match in `scheduling`); returns the match id. */
async function newPoll(over: LineupOver = {}): Promise<number> {
  const lineupId = await newLineup(over);
  const [m] = nonEmpty(
    await db()
      .insert(schema.communityLineupMatches)
      .values({
        lineupId,
        gameId: ctx.posts.testApp.seed.game.id,
        status: 'scheduling',
      })
      .returning(),
    'match',
  );
  return m.id;
}

async function rows(kind: Kind, subjectId: number) {
  const p = schema.eventPlanningPosts;
  return db()
    .select()
    .from(p)
    .where(and(eq(p.subjectKind, kind), eq(p.subjectId, subjectId)));
}

async function only(kind: Kind, subjectId: number) {
  const all = await rows(kind, subjectId);
  expect(all).toHaveLength(1);
  return nonEmpty(all, 'post row')[0];
}

const tagId = (name: string) =>
  fake.forums.get(channelId)?.tags.find((t) => t.name === name)?.id;

/** The post was made due now (closes_at within [before, now]). */
function expectDueNow(closesAt: Date | null, before: number): void {
  expect(closesAt?.getTime()).toBeGreaterThanOrEqual(before);
  expect(closesAt?.getTime()).toBeLessThanOrEqual(Date.now());
}

beforeAll(async () => {
  ctx = await bootDiscussion('evplub');
  events = app().get(EventPlanningPostsService);
  subjects = app().get(EventPlanningSubjectPosts);
});

beforeEach(async () => {
  fake = stubForumGateway(ctx.posts.testApp);
  createPost = stubPlanning();
  await pinForum();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('ROK-2419 AC1/AC3/AC10 — a hub event in event-planning', () => {
  it('AC1: an unbound hub event gets ONE post, Event tag only, closes at end + grace', async () => {
    const eventId = await newEvent(await newHub(ctx.posts));
    const ref = await events.ensureEventPost(eventId);
    expect(createPost).toHaveBeenCalledTimes(1);
    expect(createPost).toHaveBeenCalledWith(
      channelId,
      expect.objectContaining({ tagIds: [tagId(EVENT_TAG_NAME)] }),
    );
    expect(tagId(EVENT_TAG_NAME)).toBeDefined();
    const row = await only('event', eventId);
    expect(ref).toEqual({
      postId: row.id,
      forumId,
      discordThreadId: row.discordThreadId,
    });
    expect(row.closesAt?.getTime()).toBe(
      (await eventEnd(eventId)) + WRITE_GRACE_MS,
    );
  });

  it('AC3: a bound hub event never gets a registry post', async () => {
    const guildId = await newHub(ctx.posts);
    await bind(guildId);
    const eventId = await newEvent(guildId);
    expect(await events.ensureEventPost(eventId)).toBeNull();
    expect(createPost).not.toHaveBeenCalled();
    expect(await rows('event', eventId)).toEqual([]);
  });

  it.each([
    ['hidden', hiddenHub],
    ['archived', archivedHub],
  ])('F1: an unbound but %s hub event gets nothing', async (_, make) => {
    const eventId = await newEvent(await make());
    expect(await events.ensureEventPost(eventId)).toBeNull();
    expect(createPost).not.toHaveBeenCalled();
    expect(await rows('event', eventId)).toEqual([]);
  });

  it('AC10: with no event-planning forum nothing posts and nothing throws', async () => {
    jest.restoreAllMocks();
    fake = stubForumGateway(ctx.posts.testApp);
    createPost = stubPlanning();
    await pinForum(true);
    const eventId = await newEvent(await newHub(ctx.posts));
    await expect(events.ensureEventPost(eventId)).resolves.toBeNull();
    expect(createPost).not.toHaveBeenCalled();
    expect(await rows('event', eventId)).toEqual([]);
  });
});

describe('ROK-2419 AC2 — resolvePingThread falls back for an unbound hub', () => {
  it('targets the planning post: none before the first line, then the registry row', async () => {
    const eventId = await newEvent(await newHub(ctx.posts));
    expect(await resolvePingThread(db(), eventId)).toMatchObject({
      kind: 'planning',
      eventId,
      cancelled: false,
      post: null,
    });
    await events.ensureEventPost(eventId);
    const row = await only('event', eventId);
    expect(await resolvePingThread(db(), eventId)).toMatchObject({
      kind: 'planning',
      eventId,
      post: {
        id: row.id,
        discordThreadId: row.discordThreadId,
        locked: false,
      },
    });
  });

  it.each([
    ['hidden', hiddenHub],
    ['archived', archivedHub],
  ])('F1: an unbound but %s hub event has no target', async (_, make) => {
    const eventId = await newEvent(await make());
    expect(await resolvePingThread(db(), eventId)).toBeNull();
  });
});

describe('ROK-2419 AC4/AC5/AC7 — hub polls and lineups', () => {
  it('AC4: a public poll of an unbound hub gets ONE `Poll` post, no closes_at', async () => {
    const matchId = await newPoll({ guildId: await newHub(ctx.posts) });
    const first = await subjects.ensurePollPost(matchId);
    expect(await subjects.ensurePollPost(matchId)).toEqual(first);
    expect(createPost).toHaveBeenCalledTimes(1);
    expect(createPost).toHaveBeenCalledWith(
      channelId,
      expect.objectContaining({ tagIds: [tagId(POLL_TAG_NAME)] }),
    );
    const row = await only('poll', matchId);
    expect(first?.postId).toBe(row.id);
    expect(row.closesAt).toBeNull();
  });

  it('AC5: a voting lineup of an unbound hub gets ONE `Lineup` post', async () => {
    const lineupId = await votingLineup(await newHub(ctx.posts));
    expect(await subjects.ensureLineupPost(lineupId)).not.toBeNull();
    expect(createPost).toHaveBeenCalledWith(
      channelId,
      expect.objectContaining({ tagIds: [tagId(LINEUP_TAG_NAME)] }),
    );
    expect((await only('lineup', lineupId)).closesAt).toBeNull();
  });

  it('AC5: the catch-up posts a row-less voting lineup of an unbound hub', async () => {
    const lineupId = await votingLineup(await newHub(ctx.posts));
    await subjects.ensureMissingLineupPosts(new Date());
    expect(await rows('lineup', lineupId)).toHaveLength(1);
  });

  it('AC7: a private poll or lineup of an unbound hub gets nothing', async () => {
    const guildId = await newHub(ctx.posts);
    const matchId = await newPoll({ guildId, visibility: 'private' });
    const lineupId = await votingLineup(guildId, { visibility: 'private' });
    expect(await subjects.ensurePollPost(matchId)).toBeNull();
    expect(await subjects.ensureLineupPost(lineupId)).toBeNull();
    expect(createPost).not.toHaveBeenCalled();
  });

  it.each([
    ['hidden', hiddenHub],
    ['archived', archivedHub],
  ])('F1: unbound, %s hub poll/lineup: none', async (_, make) => {
    const guildId = await make();
    const matchId = await newPoll({ guildId });
    const lineupId = await votingLineup(guildId);
    expect(await subjects.ensurePollPost(matchId)).toBeNull();
    expect(await subjects.ensureLineupPost(lineupId)).toBeNull();
    expect(createPost).not.toHaveBeenCalled();
  });

  it('F1: the catch-up filters hidden/archived hubs BEFORE its LIMIT', async () => {
    const visible = await votingLineup(await newHub(ctx.posts));
    // Newer (higher id) row-less lineups that must never take the one slot.
    await votingLineup(await hiddenHub());
    await votingLineup(await archivedHub());
    const ids = await findVotingLineupsWithoutPlanningPost(
      db(),
      forumId,
      new Date(),
      1,
    );
    expect(ids).toEqual([visible]);
  });
});

describe('ROK-2419 AC9 — re-deriving keeps an unbound hub open', () => {
  it('event: syncEvent keeps end + grace; once bound it is due now', async () => {
    const guildId = await newHub(ctx.posts);
    const eventId = await newEvent(guildId);
    await events.ensureEventPost(eventId);
    await events.syncEvent(eventId);
    const end = (await eventEnd(eventId)) + WRITE_GRACE_MS;
    expect((await only('event', eventId)).closesAt?.getTime()).toBe(end);
    await bind(guildId);
    const before = Date.now();
    await events.syncEvent(eventId);
    expectDueNow((await only('event', eventId)).closesAt, before);
  });

  it('poll: syncPoll keeps it open; once bound it is due now', async () => {
    const guildId = await newHub(ctx.posts);
    const matchId = await newPoll({ guildId });
    await subjects.ensurePollPost(matchId);
    await subjects.syncPoll(matchId, new Date());
    expect((await only('poll', matchId)).closesAt).toBeNull();
    await bind(guildId);
    const before = Date.now();
    await subjects.syncPoll(matchId, new Date());
    expectDueNow((await only('poll', matchId)).closesAt, before);
  });

  it('lineup: syncLineup keeps it open; once bound it is due now', async () => {
    const guildId = await newHub(ctx.posts);
    const lineupId = await votingLineup(guildId);
    await subjects.ensureLineupPost(lineupId);
    await subjects.syncLineup(lineupId, new Date());
    expect((await only('lineup', lineupId)).closesAt).toBeNull();
    await bind(guildId);
    const before = Date.now();
    await subjects.syncLineup(lineupId, new Date());
    expectDueNow((await only('lineup', lineupId)).closesAt, before);
  });
});

/** Mark the row locked, as the sweep does once it is due. */
async function lockRow(postId: number): Promise<void> {
  const p = schema.eventPlanningPosts;
  await db()
    .update(p)
    .set({ discordLockedAt: new Date() })
    .where(eq(p.id, postId));
}

describe('ROK-2419 F3 — fallback → bind → unbind reopens the SAME row', () => {
  it('event: same row id, closes_at back to end + grace, the sweep unlocks it', async () => {
    const guildId = await newHub(ctx.posts);
    const eventId = await newEvent(guildId);
    const first = await events.ensureEventPost(eventId);
    await bind(guildId);
    await events.syncEvent(eventId);
    const closed = await only('event', eventId);
    expect(closed.closesAt?.getTime()).toBeLessThanOrEqual(Date.now());
    await lockRow(closed.id);
    await unbind(guildId);
    const again = await events.ensureEventPost(eventId);
    expect(again?.postId).toBe(first?.postId);
    const row = await only('event', eventId);
    expect(row.id).toBe(closed.id);
    expect(row.closesAt?.getTime()).toBe(
      (await eventEnd(eventId)) + WRITE_GRACE_MS,
    );
    expect(createPost).toHaveBeenCalledTimes(1);
    const due = await dueRegistryLockChanges(db(), new Date(), eventId);
    expect(due).toContainEqual(
      expect.objectContaining({ postId: row.id, readOnly: false }),
    );
  });

  it('poll: same row id, closes_at back to null', async () => {
    const guildId = await newHub(ctx.posts);
    const matchId = await newPoll({ guildId });
    await subjects.ensurePollPost(matchId);
    await bind(guildId);
    await subjects.syncPoll(matchId, new Date());
    const closed = await only('poll', matchId);
    expect(closed.closesAt?.getTime()).toBeLessThanOrEqual(Date.now());
    await lockRow(closed.id);
    await unbind(guildId);
    const again = await subjects.ensurePollPost(matchId);
    expect(again?.postId).toBe(closed.id);
    const row = await only('poll', matchId);
    expect(row.closesAt).toBeNull();
    expect(createPost).toHaveBeenCalledTimes(1);
  });

  it('lineup: same row id, closes_at back to null', async () => {
    const guildId = await newHub(ctx.posts);
    const lineupId = await votingLineup(guildId);
    await subjects.ensureLineupPost(lineupId);
    await bind(guildId);
    await subjects.syncLineup(lineupId, new Date());
    const closed = await only('lineup', lineupId);
    expect(closed.closesAt?.getTime()).toBeLessThanOrEqual(Date.now());
    await lockRow(closed.id);
    await unbind(guildId);
    const again = await subjects.ensureLineupPost(lineupId);
    expect(again?.postId).toBe(closed.id);
    const row = await only('lineup', lineupId);
    expect(row.closesAt).toBeNull();
    expect(createPost).toHaveBeenCalledTimes(1);
  });
});
