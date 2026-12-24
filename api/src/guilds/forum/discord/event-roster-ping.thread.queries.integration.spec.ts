/**
 * ROK-2390 §7 — the reads behind the Discord `@event` listener against a
 * real database: which event a Discord post discusses (a hub event thread's
 * live link first, else a non-hub event's live, unlocked registry post), and
 * the author's linked RL account. Every other post resolves to null, so the
 * listener stays silent there.
 */
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import {
  bootPostsApp,
  newHub,
  type PostsCtx,
} from '../../posts/hub-posts.test-fixtures';
import {
  findLinkedAuthor,
  livePollRosterPost,
  liveRosterPost,
  resolveRosterThread,
} from './event-roster-ping.thread.queries';

let ctx: PostsCtx;
let snow = 230_000;
let subject = 2_390_000;

beforeAll(async () => {
  ctx = await bootPostsApp('rosterq');
});

const db = () => ctx.testApp.db;
/** A fresh 18-digit snowflake per call; tests never share Discord ids. */
const snowflake = (): string => `47923${String((snow += 1)).padStart(13, '0')}`;
/** A fresh event / poll id; the subject columns carry no FK. */
const nextSubject = (): number => (subject += 1);

type ThreadValues = typeof schema.hubForumThreads.$inferInsert;
type LinkValues = typeof schema.hubForumDiscordLinks.$inferInsert;
type PostValues = typeof schema.eventPlanningPosts.$inferInsert;

const HOUR = 3_600_000;

/** A forum row for a binding or a registry post. */
async function newForum(): Promise<number> {
  const [forum] = nonEmpty(
    await db()
      .insert(schema.hubForumDiscordForums)
      .values({ discordGuildId: snowflake(), channelId: snowflake() })
      .returning({ id: schema.hubForumDiscordForums.id }),
    'forum',
  );
  return forum.id;
}

/** Binds the hub at `boundAt` (null = leave it unbound). */
async function bind(guildId: number, boundAt: Date | null): Promise<void> {
  if (boundAt === null) return;
  const forumId = await newForum();
  await db()
    .insert(schema.hubForumDiscordBindings)
    .values({ guildId, forumId, ackAt: boundAt, boundAt });
}

interface HubLinked {
  guildId: number;
  threadId: number;
  discordThreadId: string;
}

/**
 * A hub forum thread plus its Discord thread link. The hub is bound an hour
 * before the link unless `boundAt` says otherwise (null = unbound).
 */
async function hubLinked(
  thread: Partial<ThreadValues>,
  link: Partial<LinkValues> = {},
  boundAt: Date | null = new Date(Date.now() - HOUR),
): Promise<HubLinked> {
  const guildId = await newHub(ctx);
  await bind(guildId, boundAt);
  const [row] = nonEmpty(
    await db()
      .insert(schema.hubForumThreads)
      .values({ guildId, title: 'Planning', body: 'hello', ...thread })
      .returning({ id: schema.hubForumThreads.id }),
    'thread',
  );
  const discordThreadId = snowflake();
  await db()
    .insert(schema.hubForumDiscordLinks)
    .values({
      guildId,
      threadId: row.id,
      kind: 'thread',
      discordThreadId,
      discordMessageId: snowflake(),
      origin: 'raidledger',
      syncState: 'synced',
      ...link,
    });
  return { guildId, threadId: row.id, discordThreadId };
}

/** {@link hubLinked}, returning only the Discord thread id. */
async function hubThread(
  thread: Partial<ThreadValues>,
  link: Partial<LinkValues> = {},
): Promise<string> {
  return (await hubLinked(thread, link)).discordThreadId;
}

/** A registry post in a fresh forum; returns the Discord thread id. */
async function registryPost(values: Partial<PostValues>): Promise<string> {
  const forumId = await newForum();
  const discordThreadId = snowflake();
  await db()
    .insert(schema.eventPlanningPosts)
    .values({
      subjectKind: 'event',
      subjectId: nextSubject(),
      forumId,
      discordThreadId,
      ...values,
    });
  return discordThreadId;
}

const resolve = (discordThreadId: string) =>
  resolveRosterThread(db(), discordThreadId);

describe('resolveRosterThread — hub event threads (ROK-2390)', () => {
  it('a live hub event thread link → its event', async () => {
    const eventId = nextSubject();
    const id = await hubThread({ eventId });
    await expect(resolve(id)).resolves.toEqual({ eventId });
  });

  it('a live hub poll thread link → its poll; detached → null', async () => {
    const matchId = nextSubject();
    const live = await hubThread({ matchId });
    const detached = await hubThread({
      matchId: nextSubject(),
      eventDetachedAt: new Date(),
    });
    await expect(resolve(live)).resolves.toEqual({ matchId });
    await expect(resolve(detached)).resolves.toBeNull();
  });

  it('a detached event thread → null', async () => {
    const id = await hubThread({
      eventId: nextSubject(),
      eventDetachedAt: new Date(),
    });
    await expect(resolve(id)).resolves.toBeNull();
  });

  it('a removed hub thread → null', async () => {
    const id = await hubThread({
      eventId: nextSubject(),
      deletedAt: new Date(),
      deletedAs: 'moderator',
    });
    await expect(resolve(id)).resolves.toBeNull();
  });

  it('a link whose Discord post was deleted → null', async () => {
    const id = await hubThread(
      { eventId: nextSubject() },
      { discordDeletedAt: new Date() },
    );
    await expect(resolve(id)).resolves.toBeNull();
  });

  it('a plain hub thread (no event) → null', async () => {
    await expect(resolve(await hubThread({}))).resolves.toBeNull();
  });

  it('a post from a previous binding (re-bound later, or unbound) → null', async () => {
    const rebound = new Date(Date.now() + HOUR);
    const stale = await hubLinked({ eventId: nextSubject() }, {}, rebound);
    const unbound = await hubLinked({ eventId: nextSubject() }, {}, null);
    await expect(resolve(stale.discordThreadId)).resolves.toBeNull();
    await expect(resolve(unbound.discordThreadId)).resolves.toBeNull();
  });
});

describe('liveRosterPost — hub event threads (ROK-2390, Codex P2-2)', () => {
  const target = (h: HubLinked) =>
    liveRosterPost(db(), {
      kind: 'hub',
      guildId: h.guildId,
      threadId: h.threadId,
      endsAt: new Date(Date.now() + HOUR),
      cancelled: false,
    });

  it("the current binding's live post → its Discord thread", async () => {
    const h = await hubLinked({ eventId: nextSubject() });
    await expect(target(h)).resolves.toBe(h.discordThreadId);
  });

  it('a post from a previous binding is never a mention target', async () => {
    const rebound = new Date(Date.now() + HOUR);
    const stale = await hubLinked({ eventId: nextSubject() }, {}, rebound);
    const unbound = await hubLinked({ eventId: nextSubject() }, {}, null);
    await expect(target(stale)).resolves.toBeNull();
    await expect(target(unbound)).resolves.toBeNull();
  });
});

describe('resolveRosterThread — non-hub registry posts (ROK-2390)', () => {
  it('a live event registry post → its event', async () => {
    const eventId = nextSubject();
    const id = await registryPost({ subjectId: eventId });
    await expect(resolve(id)).resolves.toEqual({ eventId });
  });

  it('a locked event registry post → null', async () => {
    const id = await registryPost({ discordLockedAt: new Date() });
    await expect(resolve(id)).resolves.toBeNull();
  });

  it('a deleted event registry post → null', async () => {
    const id = await registryPost({ discordDeletedAt: new Date() });
    await expect(resolve(id)).resolves.toBeNull();
  });

  it('a live poll registry post → its poll; a locked one → null', async () => {
    const matchId = nextSubject();
    const values = { subjectKind: 'poll' as const, subjectId: matchId };
    const live = await registryPost(values);
    const locked = await registryPost({
      subjectKind: 'poll',
      discordLockedAt: new Date(),
    });
    await expect(resolve(live)).resolves.toEqual({ matchId });
    await expect(resolve(locked)).resolves.toBeNull();
  });

  it('a lineup registry post → null', async () => {
    const lineup = await registryPost({ subjectKind: 'lineup' });
    await expect(resolve(lineup)).resolves.toBeNull();
  });

  it('an unknown Discord thread → null', async () => {
    await expect(resolve(snowflake())).resolves.toBeNull();
  });
});

describe('livePollRosterPost', () => {
  const target = (matchId: number) => livePollRosterPost(db(), matchId);

  it("a hub poll → its thread's Discord post", async () => {
    const matchId = nextSubject();
    const h = await hubLinked({ matchId });
    await expect(target(matchId)).resolves.toBe(h.discordThreadId);
  });

  it('a hub poll with no bound forum falls back to its registry post', async () => {
    const matchId = nextSubject();
    await hubLinked({ matchId }, {}, null);
    const post = await registryPost({
      subjectKind: 'poll',
      subjectId: matchId,
    });
    await expect(target(matchId)).resolves.toBe(post);
  });

  it('a locked or past-close registry post, or none → null', async () => {
    const locked = nextSubject();
    const closed = nextSubject();
    const past = new Date(Date.now() - HOUR);
    const poll = { subjectKind: 'poll' as const };
    await registryPost({ ...poll, subjectId: locked, discordLockedAt: past });
    await registryPost({ ...poll, subjectId: closed, closesAt: past });
    await expect(target(locked)).resolves.toBeNull();
    await expect(target(closed)).resolves.toBeNull();
    await expect(target(nextSubject())).resolves.toBeNull();
  });
});

describe('findLinkedAuthor (ROK-2390)', () => {
  async function user(displayName: string | null): Promise<string> {
    const discordId = snowflake();
    await db()
      .insert(schema.users)
      .values({ discordId, username: `rq-${discordId}`, displayName });
    return discordId;
  }

  it('prefers the display name, else the username', async () => {
    const named = await user('Grumbo');
    const bare = await user(null);
    await expect(findLinkedAuthor(db(), named)).resolves.toMatchObject({
      name: 'Grumbo',
    });
    await expect(findLinkedAuthor(db(), bare)).resolves.toMatchObject({
      name: `rq-${bare}`,
    });
  });

  it('an unlinked Discord id → null', async () => {
    await expect(findLinkedAuthor(db(), snowflake())).resolves.toBeNull();
  });
});
