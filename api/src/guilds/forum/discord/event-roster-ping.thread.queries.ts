/**
 * ROK-2390 — the reads behind the Discord `@event` listener: which event a
 * Discord post discusses (a hub event thread's linked post, else a non-hub
 * event's registry post), the author's linked RL account, and the live post
 * a sent ping @mentions into.
 */
import { and, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import * as forumLinks from './hub-forum-discord-links.queries';
import type { PingThreadRef } from './hub-forum-discord-signup-pings.queries';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

const links = schema.hubForumDiscordLinks;
const threads = schema.hubForumThreads;
const posts = schema.eventPlanningPosts;
const users = schema.users;
const bindings = schema.hubForumDiscordBindings;

/** The event a Discord post discusses. */
export interface RosterThread {
  eventId: number;
}

/** A linked RL author of a Discord message. */
export interface LinkedAuthor {
  id: number;
  name: string;
}

/**
 * A hub event thread's live Discord post → its event, only while the link
 * belongs to the hub's CURRENT binding (Codex P2-2, same rule as
 * `isCurrentBindingLink`): a post left over from an unbind / re-bind is
 * ignored, as the inbound sync ignores it.
 */
async function hubEventOf(
  db: ForumDiscordDb,
  discordThreadId: string,
): Promise<RosterThread | null> {
  const [row] = await db
    .select({ eventId: threads.eventId })
    .from(links)
    .innerJoin(threads, eq(threads.id, links.threadId))
    .innerJoin(bindings, eq(bindings.guildId, links.guildId))
    .where(
      and(
        eq(links.discordThreadId, discordThreadId),
        eq(links.kind, 'thread'),
        gte(links.createdAt, bindings.boundAt),
        isNull(links.discordDeletedAt),
        isNotNull(threads.eventId),
        isNull(threads.eventDetachedAt),
        isNull(threads.deletedAt),
      ),
    )
    .limit(1);
  const eventId = row?.eventId ?? null;
  return eventId === null ? null : { eventId };
}

/** A non-hub event's live, unlocked registry post → its event. */
async function planningEventOf(
  db: ForumDiscordDb,
  discordThreadId: string,
): Promise<RosterThread | null> {
  const [row] = await db
    .select({ eventId: posts.subjectId })
    .from(posts)
    .where(
      and(
        eq(posts.discordThreadId, discordThreadId),
        eq(posts.subjectKind, 'event'),
        isNull(posts.discordDeletedAt),
        isNull(posts.discordLockedAt),
      ),
    )
    .limit(1);
  return row ? { eventId: row.eventId } : null;
}

/** The event behind a Discord thread id; null for any other post. */
export async function resolveRosterThread(
  db: ForumDiscordDb,
  discordThreadId: string,
): Promise<RosterThread | null> {
  const hub = await hubEventOf(db, discordThreadId);
  return hub ?? (await planningEventOf(db, discordThreadId));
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
  const link = await forumLinks.findThreadLink(db, ref.threadId);
  if (!link || link.discordDeletedAt || link.discordLockedAt) return null;
  if (forumLinks.isUnsent(link)) return null;
  const current = await forumLinks.isCurrentBindingLink(db, link);
  return current ? link.discordThreadId : null;
}
