/**
 * ROK-2434 — binding a forum closes the hub's event-planning posts at once
 * (`EventPlanningBindClose`), against a real database, and no interleaving
 * reopens them: a subject sync that read "unbound" before the bind (Codex
 * finding 1, guarded `closes_at` writes), a lock-sweep reopen selected
 * before the bind (finding 2, reopen recheck), and Discord gone (10003)
 * vs. Missing Access (50001, retried; P3a). Discord is spied on; the
 * resolver is pinned to a fresh forum row per test, as in the ROK-2419 spec.
 */
import { Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { DiscordAPIError } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { nonEmpty } from '../../../common/testing/narrow';
import { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import * as schema from '../../../drizzle/schema';
import { newHub } from '../../posts/hub-posts.test-fixtures';
import {
  bootDiscussion,
  type DiscussionCtx,
} from '../event-discussion/event-discussion.test-fixtures';
import { EventPlanningForumResolver } from './event-planning-forum.resolver';
import { EventPlanningBindClose } from './event-planning-posts.bind-close';
import { EventPlanningPostsGateway } from './event-planning-posts.discord';
import * as hubFacts from './event-planning-posts.hub';
import { EventPlanningPostsLockSweep } from './event-planning-posts.lock';
import * as queries from './event-planning-posts.queries';
import { EventPlanningPostsService } from './event-planning-posts.service';
import { EventPlanningSubjectPosts } from './event-planning-posts.subjects';
import { HubForumDiscordEventLockGateway } from './hub-forum-discord-event-lock.gateway';
import {
  FAKE_DISCORD_GUILD,
  snowflake,
  stubForumGateway,
} from './hub-forum-discord.test-fixtures';

/** Runs once, right after the next subject read: the bind lands "mid-sync". */
let afterRead: (() => Promise<void>) | null = null;
async function runAfterRead(): Promise<void> {
  const f = afterRead;
  afterRead = null;
  if (f) await f();
}

/**
 * Wrap the subject reads on the LIVE module namespaces the app calls
 * through. A hoisted `jest.mock` cannot reach them: `integration-setup.ts`
 * loads `AppModule` (and these modules) before the spec's mock registers,
 * so the app keeps the real exports (ROK-1307, steam-auth spec).
 */
function wrapSubjectReads(): void {
  const ev = queries.findPlanningEvent;
  jest.spyOn(queries, 'findPlanningEvent').mockImplementation(async (...a) => {
    const snap = await ev(...a);
    await runAfterRead();
    return snap;
  });
  const poll = hubFacts.findPlanningPoll;
  jest.spyOn(hubFacts, 'findPlanningPoll').mockImplementation(async (...a) => {
    const snap = await poll(...a);
    await runAfterRead();
    return snap;
  });
  const lineup = hubFacts.findPlanningLineup;
  jest
    .spyOn(hubFacts, 'findPlanningLineup')
    .mockImplementation(async (...a) => {
      const snap = await lineup(...a);
      await runAfterRead();
      return snap;
    });
}

const HOUR = 3_600_000;
type Kind = 'event' | 'poll' | 'lineup';

let ctx: DiscussionCtx;
let forumId: number;
let forumChannelId: string;
let seq = 0;

const app = () => ctx.posts.testApp.app;
const db = () => ctx.posts.testApp.db;
const hook = () => app().get(EventPlanningBindClose);
const events = () => app().get(EventPlanningPostsService);
const subjects = () => app().get(EventPlanningSubjectPosts);
const lockSweep = () => app().get(EventPlanningPostsLockSweep);
const posts = schema.eventPlanningPosts;

function stubPlanning(): void {
  const gw = app().get(EventPlanningPostsGateway);
  jest.spyOn(gw, 'isOnline').mockReturnValue(true);
  jest.spyOn(gw, 'renameThread').mockResolvedValue('ok');
  jest.spyOn(gw, 'deleteThread').mockResolvedValue('ok');
  jest
    .spyOn(gw, 'createPost')
    .mockImplementation(() => Promise.resolve(snowflake()));
}

async function pinForum(): Promise<void> {
  const fake = stubForumGateway(ctx.posts.testApp);
  const channelId = fake.put({ tags: [] }).id;
  forumChannelId = channelId;
  const [f] = nonEmpty(
    await db()
      .insert(schema.hubForumDiscordForums)
      .values({ discordGuildId: FAKE_DISCORD_GUILD, channelId })
      .returning(),
    'forum',
  );
  forumId = f.id;
  const forum = { forumId: f.id, channelId, managed: true, webhookId: null };
  jest
    .spyOn(app().get(EventPlanningForumResolver), 'resolve')
    .mockResolvedValue({ forum, candidates: [], warning: null });
}

/** Insert the binding (committed), then run the bind hook, as `bindLocked`. */
async function bindAndClose(guildId: number): Promise<number> {
  const at = new Date();
  await db()
    .insert(schema.hubForumDiscordBindings)
    .values({ guildId, forumId, tagId: null, ackAt: at, boundAt: at });
  return hook().closeForBoundHub(guildId);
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

async function newLineup(
  guildId: number,
  status: 'voting' | 'decided',
): Promise<number> {
  seq += 1;
  const [l] = nonEmpty(
    await db()
      .insert(schema.communityLineups)
      .values({
        title: `Bind race subject ${seq}`,
        phaseDurationOverride:
          status === 'decided' ? { standalone: true } : null,
        status,
        visibility: 'public',
        createdBy: ctx.ids.creator,
        guildId,
        publicSlug: randomBytes(8).toString('hex'),
      })
      .returning(),
    'lineup',
  );
  return l.id;
}

/** A standalone poll (match in `scheduling`); returns the match id. */
async function newPoll(guildId: number): Promise<number> {
  const lineupId = await newLineup(guildId, 'decided');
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

/** A subject of `kind` in `guildId` with its live registry post. */
async function withPost(
  kind: Kind,
  guildId: number | null,
): Promise<{ subjectId: number; postId: number }> {
  let subjectId: number;
  if (kind === 'event') {
    subjectId = await newEvent(guildId);
    await events().ensureEventPost(subjectId);
  } else if (kind === 'poll') {
    subjectId = await newPoll(guildId ?? 0);
    await subjects().ensurePollPost(subjectId);
  } else {
    subjectId = await newLineup(guildId ?? 0, 'voting');
    await subjects().ensureLineupPost(subjectId);
  }
  return { subjectId, postId: (await only(kind, subjectId)).id };
}

async function only(kind: Kind, subjectId: number) {
  const all = await db()
    .select()
    .from(posts)
    .where(and(eq(posts.subjectKind, kind), eq(posts.subjectId, subjectId)));
  expect(all).toHaveLength(1);
  return nonEmpty(all, 'post row')[0];
}

async function row(postId: number) {
  const [p] = nonEmpty(
    await db().select().from(posts).where(eq(posts.id, postId)),
    'post',
  );
  return p;
}

async function setRow(
  postId: number,
  set: Partial<typeof posts.$inferInsert>,
): Promise<void> {
  await db().update(posts).set(set).where(eq(posts.id, postId));
}

function expectClosed(closesAt: Date | null): void {
  expect(closesAt).not.toBeNull();
  expect(closesAt?.getTime()).toBeLessThanOrEqual(Date.now());
}

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

/** Bot online; the lock gateway's FIRST call (the reopen) waits on `gate`. */
function pausedGateway(gate: Promise<void>) {
  jest
    .spyOn(app().get(DiscordBotClientService), 'isConnected')
    .mockReturnValue(true);
  const reached = deferred();
  const setReadOnly = jest
    .spyOn(app().get(HubForumDiscordEventLockGateway), 'setReadOnly')
    .mockImplementationOnce(async () => {
      reached.resolve();
      await gate;
      return 'ok';
    })
    .mockResolvedValue('ok');
  return { setReadOnly, reached: reached.promise };
}

const discordError = (code: number, status: number) =>
  new DiscordAPIError(
    { code, message: `code ${code}` },
    code,
    status,
    'PATCH',
    '/channels/x',
    {},
  );

/** Bot online; the real lock gateway sees `guild.channels.fetch` reject. */
function guildRejecting(err: unknown): void {
  const client = app().get(DiscordBotClientService);
  jest.spyOn(client, 'isConnected').mockReturnValue(true);
  const guild = { channels: { fetch: jest.fn().mockRejectedValue(err) } };
  jest
    .spyOn(client, 'getGuild')
    .mockReturnValue(guild as unknown as ReturnType<typeof client.getGuild>);
}

beforeAll(async () => {
  ctx = await bootDiscussion('evpbrace');
});

beforeEach(async () => {
  afterRead = null;
  wrapSubjectReads();
  stubPlanning();
  await pinForum();
});

afterEach(() => {
  afterRead = null;
  jest.restoreAllMocks();
});

describe('ROK-2434 AC1/AC3 — the bind hook closes the hub posts at once', () => {
  it('closes only the bound hub live open event, poll and lineup posts; a rerun changes 0', async () => {
    const hub = await newHub(ctx.posts);
    const ev = await withPost('event', hub);
    const poll = await withPost('poll', hub);
    const lineup = await withPost('lineup', hub);
    const other = await withPost('event', await newHub(ctx.posts));
    const nonHub = await withPost('event', null);
    const past = new Date(Date.now() - HOUR);
    const alreadyDue = await withPost('event', hub);
    await setRow(alreadyDue.postId, { closesAt: past });
    const deleted = await withPost('event', hub);
    await setRow(deleted.postId, { discordDeletedAt: new Date() });
    const deletedBefore = (await row(deleted.postId)).closesAt;
    const otherBefore = (await row(other.postId)).closesAt;
    const nonHubBefore = (await row(nonHub.postId)).closesAt;

    expect(await bindAndClose(hub)).toBe(3);
    for (const p of [ev, poll, lineup]) {
      expectClosed((await row(p.postId)).closesAt);
    }
    expect((await row(alreadyDue.postId)).closesAt).toEqual(past);
    expect((await row(deleted.postId)).closesAt).toEqual(deletedBefore);
    expect((await row(other.postId)).closesAt).toEqual(otherBefore);
    expect((await row(nonHub.postId)).closesAt).toEqual(nonHubBefore);
    expect(await hook().closeForBoundHub(hub)).toBe(0);
  });
});

describe('ROK-2434 finding 1 — a stale subject sync never reopens a closed post', () => {
  const syncs: [Kind, (id: number) => Promise<void>][] = [
    ['event', (id) => events().syncEvent(id)],
    ['poll', (id) => subjects().syncPoll(id, new Date())],
    ['lineup', (id) => subjects().syncLineup(id, new Date())],
  ];

  it.each(syncs)(
    '%s: the sync read "unbound", the bind + hook land before its write ⇒ still closed',
    async (kind, sync) => {
      const hub = await newHub(ctx.posts);
      const { subjectId, postId } = await withPost(kind, hub);
      // A stored value the re-derive disagrees with, so the sync writes.
      await setRow(postId, { closesAt: new Date(Date.now() + 10 * 60_000) });
      let closed = -1;
      afterRead = async () => {
        closed = await bindAndClose(hub);
      };
      await sync(subjectId);
      expect(closed).toBe(1);
      expectClosed((await row(postId)).closesAt);
    },
  );

  it.each(syncs)(
    '%s: the sync writes first, then the bind + hook ⇒ closed',
    async (kind, sync) => {
      const hub = await newHub(ctx.posts);
      const { subjectId, postId } = await withPost(kind, hub);
      await setRow(postId, { closesAt: new Date(Date.now() + 10 * 60_000) });
      await sync(subjectId);
      // The guard let the legitimate opening write through (both differ
      // from the seeded +10 min): event ⇒ end + grace, poll / lineup ⇒ null.
      const synced = (await row(postId)).closesAt;
      if (kind === 'event') {
        expect(synced?.getTime()).toBeGreaterThan(Date.now() + HOUR);
      } else {
        expect(synced).toBeNull();
      }
      expect(await bindAndClose(hub)).toBe(1);
      expectClosed((await row(postId)).closesAt);
    },
  );
});

describe('ROK-2434 finding 2 — a reopen selected before the bind is relocked', () => {
  /** A locked event post due to reopen (closes_at in the future). */
  async function lockedReopenable(hub: number) {
    const p = await withPost('event', hub);
    await setRow(p.postId, { discordLockedAt: new Date() });
    return { ...p, thread: (await row(p.postId)).discordThreadId };
  }

  it('sweep: the reopen lands after the hook ⇒ last call locks, row locked', async () => {
    const hub = await newHub(ctx.posts);
    const { subjectId, postId, thread } = await lockedReopenable(hub);
    const gate = deferred();
    const { setReadOnly, reached } = pausedGateway(gate.promise);
    const sweeping = lockSweep().sweepEvent(subjectId);
    await reached;
    expect(await bindAndClose(hub)).toBe(1);
    gate.resolve();
    await sweeping;
    expect(setReadOnly.mock.calls).toEqual([
      [thread, false],
      [thread, true],
    ]);
    const after = await row(postId);
    expect(after.discordLockedAt).not.toBeNull();
    expectClosed(after.closesAt);
  });

  it("reopenIfPending: the reopen lands after the hook ⇒ 'closed', row locked", async () => {
    const hub = await newHub(ctx.posts);
    const { postId, thread } = await lockedReopenable(hub);
    const gate = deferred();
    const { setReadOnly, reached } = pausedGateway(gate.promise);
    const reopening = lockSweep().reopenIfPending(postId);
    await reached;
    expect(await bindAndClose(hub)).toBe(1);
    gate.resolve();
    await expect(reopening).resolves.toBe('closed');
    expect(setReadOnly.mock.calls.at(-1)).toEqual([thread, true]);
    expect((await row(postId)).discordLockedAt).not.toBeNull();
  });
});

describe('ROK-2434 P3a — Discord gone vs. Missing Access after the hook', () => {
  it('10003 Unknown Channel ⇒ recorded deleted, never locked', async () => {
    const hub = await newHub(ctx.posts);
    const { subjectId, postId } = await withPost('event', hub);
    await bindAndClose(hub);
    guildRejecting(discordError(10003, 404));
    await lockSweep().sweepEvent(subjectId);
    const after = await row(postId);
    expect(after.discordDeletedAt).not.toBeNull();
    expect(after.discordLockedAt).toBeNull();
  });

  it('50001 Missing Access ⇒ untouched and still due; locks once access returns', async () => {
    const hub = await newHub(ctx.posts);
    const { subjectId, postId } = await withPost('event', hub);
    await bindAndClose(hub);
    guildRejecting(discordError(50001, 403));
    await lockSweep().sweepEvent(subjectId);
    const after = await row(postId);
    expect(after.discordDeletedAt).toBeNull();
    expect(after.discordLockedAt).toBeNull();
    expectClosed(after.closesAt);
    jest.restoreAllMocks();
    const { setReadOnly } = pausedGateway(Promise.resolve());
    await lockSweep().sweepEvent(subjectId);
    expect(setReadOnly).toHaveBeenCalledWith(after.discordThreadId, true);
    expect((await row(postId)).discordLockedAt).not.toBeNull();
  });
});

describe('ROK-2434 L1-I4 — a throwing bind hook never fails the bind', () => {
  it('PUT bind succeeds, the binding row exists and the hook failure is logged', async () => {
    const hub = await newHub(ctx.posts);
    const { postId } = await withPost('event', hub);
    const close = jest
      .spyOn(hook(), 'closeForBoundHub')
      .mockRejectedValue(new Error('db down'));
    jest.spyOn(hook(), 'kickSweep').mockImplementation(() => undefined);
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const res = await ctx.posts.testApp.request
      .put(`/guilds/${hub}/forum-discord`)
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({ mode: 'existing', channelId: forumChannelId, ack: true });
    expect(res.status).toBe(200);
    expect(close).toHaveBeenCalledWith(hub);
    const bound = await db()
      .select({ guildId: schema.hubForumDiscordBindings.guildId })
      .from(schema.hubForumDiscordBindings)
      .where(eq(schema.hubForumDiscordBindings.guildId, hub));
    expect(bound).toEqual([{ guildId: hub }]);
    expect(warn).toHaveBeenCalledWith(
      `Planning bind close for hub ${String(hub)} failed: db down`,
    );
    // The throwing hook wrote nothing: the post is still open (closes later).
    expect((await row(postId)).closesAt?.getTime()).toBeGreaterThan(Date.now());
  });
});
