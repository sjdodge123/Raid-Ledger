import { and, inArray, isNotNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../drizzle/schema';
import { isDiscordSnowflake } from '../../auth/discord-signin-link.helpers';

/**
 * ROK-2387 — the parts of a cached Discord guild member the label reads.
 * Structural so a unit test can pass a plain object (discord.js
 * `GuildMember` satisfies it).
 */
export interface DiscordMemberNameSource {
  nickname: string | null;
  user: { globalName: string | null; username: string };
}

/** A user whose Discord account is linked (`users.discord_id` set). */
export interface LinkedDiscordUser {
  id: number;
  discordId: string;
  /** `users.username` — the Discord @username from OAuth. */
  username: string;
}

/** Discord's nickname/global-name ceiling is 32; leave room, never unbounded. */
const MAX_LABEL = 64;

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  // By code point, so a surrogate pair (emoji) is never split in half.
  return trimmed === ''
    ? null
    : Array.from(trimmed).slice(0, MAX_LABEL).join('');
}

/**
 * Operator ruling 2026-12-01: guild nickname → global display name →
 * @username. `member` is the bot's cached guild member (absent when the
 * cache has not seen them); `username` is the stored @username fallback.
 */
export function pickOwnerDiscordName(
  member: DiscordMemberNameSource | undefined,
  username: string,
): string | null {
  return (
    clean(member?.nickname) ??
    clean(member?.user.globalName) ??
    clean(member?.user.username) ??
    clean(username)
  );
}

/** ONE query: the linked-Discord users among `userIds` (unlinked dropped). */
export async function loadLinkedDiscordUsers(
  db: PostgresJsDatabase<typeof schema>,
  userIds: readonly number[],
): Promise<LinkedDiscordUser[]> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return [];
  const u = schema.users;
  const rows = await db
    .select({ id: u.id, discordId: u.discordId, username: u.username })
    .from(u)
    .where(and(inArray(u.id, ids), isNotNull(u.discordId)));
  // `local:` / `unlinked:` stand-ins are not a linked Discord account.
  return rows.flatMap((r) =>
    isDiscordSnowflake(r.discordId)
      ? [{ id: r.id, discordId: r.discordId, username: r.username }]
      : [],
  );
}

/** `characters.id` → owning `users.id` for the ids given (one query). */
export async function loadCharacterOwners(
  db: PostgresJsDatabase<typeof schema>,
  characterIds: readonly string[],
): Promise<Map<string, number>> {
  const ids = [...new Set(characterIds)];
  if (ids.length === 0) return new Map();
  const c = schema.characters;
  const rows = await db
    .select({ id: c.id, userId: c.userId })
    .from(c)
    .where(inArray(c.id, ids));
  return new Map(rows.map((r) => [r.id, r.userId]));
}

/** `key` → label for each pair whose owner resolved; empty → `{}`. */
export function namesByKey(
  pairs: Iterable<readonly [string, number]>,
  names: ReadonlyMap<number, string>,
): { ownerDiscordNames?: Record<string, string> } {
  const out: Record<string, string> = {};
  for (const [key, userId] of pairs) {
    const name = names.get(userId);
    if (name) out[key] = name;
  }
  return Object.keys(out).length > 0 ? { ownerDiscordNames: out } : {};
}
