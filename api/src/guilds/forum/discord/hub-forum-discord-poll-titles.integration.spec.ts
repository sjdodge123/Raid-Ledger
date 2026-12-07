/**
 * ROK-2422 (backlog L4629) — the reconnect poll-title catch-up's read,
 * `findLivePollThreads`, against a real database. The unit spec mocks the
 * db, so the live filter (attached, not detached, writable or inside its
 * close grace), the thread-kind link join (a reply-kind link on the same
 * thread is seeded and must not surface) and the newest-first order are
 * only proven here.
 */
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import {
  bootPostsApp,
  newHub,
  type PostsCtx,
} from '../../posts/hub-posts.test-fixtures';
import { findLivePollThreads } from './hub-forum-discord-poll-titles';

const HOUR = 3_600_000;
/** Match ids no other spec seeds (`match_id` has no FK). */
const BASE = 942_200;

let ctx: PostsCtx;
let seq = 0;

beforeAll(async () => {
  ctx = await bootPostsApp('hfdpt');
});

async function pollThread(
  g: number,
  over: Partial<typeof schema.hubForumThreads.$inferInsert>,
) {
  seq += 1;
  const [t] = nonEmpty(
    await ctx.testApp.db
      .insert(schema.hubForumThreads)
      .values({
        guildId: g,
        title: `Poll ${seq}`,
        body: `Poll ${seq} body`,
        authorId: ctx.userIds.officerA,
        ...over,
      })
      .returning(),
    'thread',
  );
  return t;
}

async function sentLink(g: number, threadId: number) {
  const discordId = `9422${Date.now()}${(seq += 1)}`;
  await ctx.testApp.db.insert(schema.hubForumDiscordLinks).values({
    guildId: g,
    kind: 'thread',
    threadId,
    discordThreadId: discordId,
    discordMessageId: discordId,
    origin: 'raidledger',
    // The link check allows only pending/synced/failed (migration 0306).
    syncState: 'synced',
    attempts: 0,
  });
  return discordId;
}

/**
 * Review MINOR 2: a `kind='reply'` link on the same thread — the join's
 * `kind='thread'` filter must keep it out (no extra row, no wrong link).
 */
async function replyLink(g: number, threadId: number) {
  const [reply] = nonEmpty(
    await ctx.testApp.db
      .insert(schema.hubForumReplies)
      .values({
        guildId: g,
        threadId,
        body: 'reply',
        authorId: ctx.userIds.officerA,
      })
      .returning(),
    'reply',
  );
  const discordId = `9423${Date.now()}${(seq += 1)}`;
  await ctx.testApp.db.insert(schema.hubForumDiscordLinks).values({
    guildId: g,
    kind: 'reply',
    threadId,
    replyId: reply.id,
    discordThreadId: `9424${Date.now()}${seq}`,
    discordMessageId: discordId,
    origin: 'raidledger',
    syncState: 'synced',
    attempts: 0,
  });
  return discordId;
}

describe('ROK-2301 findLivePollThreads (real DB)', () => {
  it('returns live poll threads newest first with their thread link only', async () => {
    const g = await newHub(ctx);
    const now = new Date();
    const linked = await pollThread(g, { matchId: BASE + 1 });
    const postId = await sentLink(g, linked.id);
    const linkedReplyId = await replyLink(g, linked.id);
    const unlinked = await pollThread(g, { matchId: BASE + 2 });
    const unlinkedReplyId = await replyLink(g, unlinked.id);
    await pollThread(g, {
      matchId: BASE + 3,
      writeClosesAt: new Date(now.getTime() + HOUR),
    });
    // Not live: closed, detached, or not a poll thread at all.
    await pollThread(g, {
      matchId: BASE + 4,
      writeClosesAt: new Date(now.getTime() - HOUR),
    });
    await pollThread(g, {
      matchId: BASE + 5,
      eventDetachedAt: new Date(now.getTime() - HOUR),
    });
    const plain = await pollThread(g, {});
    await sentLink(g, plain.id);

    const rows = (await findLivePollThreads(ctx.testApp.db, now)).filter(
      (r) => r.matchId > BASE && r.matchId <= BASE + 5,
    );

    expect(rows.map((r) => r.matchId)).toEqual([BASE + 3, BASE + 2, BASE + 1]);
    expect(rows.map((r) => r.link?.discordMessageId ?? null)).toEqual([
      null,
      null,
      postId,
    ]);
    expect(rows[2]?.link).toMatchObject({
      kind: 'thread',
      threadId: linked.id,
    });
    const seen = rows.map((r) => r.link?.discordMessageId);
    expect(seen).not.toContain(linkedReplyId);
    expect(seen).not.toContain(unlinkedReplyId);
  });
});
