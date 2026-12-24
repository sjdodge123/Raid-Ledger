/**
 * ROK-2390 — the reads behind the Discord `@event` listener: which event or
 * scheduling poll a Discord post discusses (a hub thread's linked post, else a
 * registry post in the event-planning forum), the author's linked RL account,
 * and the live post a sent ping @mentions into.
 */
import { and, eq, gte, inArray, isNull } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import { rosterPingSubject } from '../roster-ping/roster-ping.reply';
import type { RosterPingSubject } from '../roster-ping/roster-ping.subject';
import { findLivePollThread } from '../subject-discussion/poll-discussion.queries';
import { findPlanningPoll } from './event-planning-posts.hub';
import { findLivePlanningPost } from './event-planning-posts.queries';
import { pollOnPlanningPath } from './event-planning-posts.subjects.rules';
import * as forumLinks from './hub-forum-discord-links.queries';
import type { PingThreadRef } from './hub-forum-discord-signup-pings.queries';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

const links = schema.hubForumDiscordLinks;
const threads = schema.hubForumThreads;
const posts = schema.eventPlanningPosts;
const users = schema.users;
const bindings = schema.hubForumDiscordBindings;

/** A linked RL author of a Discord message. */
export interface LinkedAuthor {
  id: number;
  name: string;
}

/**
 * A hub thread's live Discord post → its event or poll, only while the link
 * belongs to the hub's CURRENT binding (Codex P2-2, same rule as
 * `isCurrentBindingLink`): a post left over from an unbind / re-bind is
 * ignored, as the inbound sync ignores it.
 */
async function hubSubjectOf(
  db: ForumDiscordDb,
  discordThreadId: string,
): Promise<RosterPingSubject | null> {
  const [row] = await db
    .select({
      eventId: threads.eventId,
      matchId: threads.matchId,
      eventDetachedAt: threads.eventDetachedAt,
    })
    .from(links)
    .innerJoin(threads, eq(threads.id, links.threadId))
    .innerJoin(bindings, eq(bindings.guildId, links.guildId))
    .where(
      and(
        eq(links.discordThreadId, discordThreadId),
        eq(links.kind, 'thread'),
        gte(links.createdAt, bindings.boundAt),
        isNull(links.discordDeletedAt),
        isNull(threads.deletedAt),
      ),
    )
    .limit(1);
  return row ? rosterPingSubject(row) : null;
}

/** A live, unlocked registry post → its event or poll (never a lineup). */
async function planningSubjectOf(
  db: ForumDiscordDb,
  discordThreadId: string,
): Promise<RosterPingSubject | null> {
  const [row] = await db
    .select({ kind: posts.subjectKind, id: posts.subjectId })
    .from(posts)
    .where(
      and(
        eq(posts.discordThreadId, discordThreadId),
        inArray(posts.subjectKind, ['event', 'poll']),
        isNull(posts.discordDeletedAt),
        isNull(posts.discordLockedAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  return row.kind === 'poll' ? { matchId: row.id } : { eventId: row.id };
}

/** The event or poll behind a Discord thread id; null for any other post. */
export async function resolveRosterThread(
  db: ForumDiscordDb,
  discordThreadId: string,
): Promise<RosterPingSubject | null> {
  const hub = await hubSubjectOf(db, discordThreadId);
  return hub ?? (await planningSubjectOf(db, discordThreadId));
}

/** The RL account linked to a Discord id, display name preferred. */
export async function findLinkedAuthor(
  db: ForumDiscordDb,
  discordId: string,
): Promise<LinkedAuthor | null> {
  const [row] = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      username: users.username,
    })
    .from(users)
    .where(eq(users.discordId, discordId))
    .limit(1);
  if (!row) return null;
  return { id: row.id, name: row.displayName ?? row.username };
}

/**
 * The live Discord post of a ping target, never created: null when the
 * event is cancelled or the post is missing, unsent, deleted, locked or
 * from a previous binding of the hub (Codex P2-2).
 */
export async function liveRosterPost(
  db: ForumDiscordDb,
  ref: PingThreadRef,
): Promise<string | null> {
  if (ref.cancelled) return null;
  if (ref.kind === 'planning') {
    const post = ref.post;
    return post && !post.locked ? post.discordThreadId : null;
  }
  return liveHubPost(db, ref.threadId);
}

/** A hub thread's live, unlocked Discord post under the current binding. */
async function liveHubPost(
  db: ForumDiscordDb,
  threadId: number,
): Promise<string | null> {
  const link = await forumLinks.findThreadLink(db, threadId);
  if (!link || link.discordDeletedAt || link.discordLockedAt) return null;
  if (forumLinks.isUnsent(link)) return null;
  const current = await forumLinks.isCurrentBindingLink(db, link);
  return current ? link.discordThreadId : null;
}

/**
 * The live Discord post of a poll, never created: its hub thread's post, else
 * its registry post (ROK-2419: also a hub poll whose hub has no bound forum).
 * Null when neither is live, unlocked and before its close, or when the poll
 * left the shared forum (private, hub hidden or since bound) and its post is
 * only waiting for the sweep to close it.
 */
export async function livePollRosterPost(
  db: ForumDiscordDb,
  matchId: number,
  now: Date = new Date(),
): Promise<string | null> {
  const thread = await findLivePollThread(db, matchId);
  const hubPost = thread ? await liveHubPost(db, thread.id) : null;
  if (hubPost !== null) return hubPost;
  const post = await findLivePlanningPost(db, 'poll', matchId);
  if (!post || post.discordLockedAt !== null) return null;
  if (post.closesAt !== null && post.closesAt <= now) return null;
  const poll = await findPlanningPoll(db, matchId);
  return poll && pollOnPlanningPath(poll) ? post.discordThreadId : null;
}
