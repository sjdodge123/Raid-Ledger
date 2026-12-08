/**
 * ROK-2434 (Codex plan review finding 2) — a sweep (or `reopenIfPending`)
 * selected a REOPEN before a bind and records it after the bind hook made
 * the post due. Re-read the row right after the reopen is recorded: if it
 * is due now, the caller locks it again at once.
 */
import { eq } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

const posts = schema.eventPlanningPosts;

/** Live and `closes_at` at or before `at` (read fresh, after the reopen). */
export async function reopenedPostDueNow(
  db: ForumDiscordDb,
  postId: number,
  at: Date = new Date(),
): Promise<boolean> {
  const [row] = await db
    .select({ closesAt: posts.closesAt, deletedAt: posts.discordDeletedAt })
    .from(posts)
    .where(eq(posts.id, postId));
  if (!row || row.deletedAt !== null || row.closesAt === null) return false;
  return row.closesAt <= at;
}
