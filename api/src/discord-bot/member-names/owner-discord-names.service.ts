import { Inject, Injectable } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import { DiscordBotClientService } from '../discord-bot-client.service';
import {
  loadCharacterOwners,
  loadLinkedDiscordUsers,
  namesByKey,
  pickOwnerDiscordName,
} from './owner-discord-name.helpers';

/** The optional `{ ownerDiscordNames }` spread a hub payload carries. */
export type OwnerDiscordNamesSection = {
  ownerDiscordNames?: Record<string, string>;
};

/**
 * ROK-2387 — the linked Discord name shown after a character name on hubs
 * (`Thrall (roknua)`). Callers resolve it ONLY for a signed-in hub member or
 * staff (operator ruling 2026-12-01); a visitor's payload omits it.
 *
 * One `users` query per call; the nickname/global name come from the bot's
 * in-memory guild member cache (no Discord API call). A member the cache has
 * not seen — or a disconnected bot — falls back to the stored @username.
 */
@Injectable()
export class OwnerDiscordNamesService {
  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    private readonly bot: DiscordBotClientService,
  ) {}

  /** userId → label, for the linked users among `userIds`. */
  async resolve(userIds: readonly number[]): Promise<Map<number, string>> {
    const users = await loadLinkedDiscordUsers(this.db, userIds);
    const cache = this.bot.getGuild()?.members.cache;
    const out = new Map<number, string>();
    for (const u of users) {
      const name = pickOwnerDiscordName(cache?.get(u.discordId), u.username);
      if (name) out.set(u.id, name);
    }
    return out;
  }

  /**
   * `{ ownerDiscordNames }` keyed by `characters.id` for the given WoW/RL
   * character ids (nulls skipped): one characters read + one users read.
   * `{}` when none resolves, so the key is omitted from the payload.
   */
  async byCharacterIds(
    characterIds: readonly (string | null)[],
  ): Promise<OwnerDiscordNamesSection> {
    const owners = await loadCharacterOwners(
      this.db,
      characterIds.flatMap((id) => (id ? [id] : [])),
    );
    if (owners.size === 0) return {};
    return namesByKey(owners, await this.resolve([...owners.values()]));
  }

  /**
   * `{ ownerDiscordNames }` keyed by `characterId` for rows that already carry
   * their user (event signups): one users read, no characters read. Rows
   * without a character are skipped.
   */
  async byCharacterRows(
    rows: readonly { characterId: string | null; userId: number }[],
  ): Promise<OwnerDiscordNamesSection> {
    const pairs = new Map<string, number>();
    for (const r of rows) {
      if (r.characterId) pairs.set(r.characterId, r.userId);
    }
    return this.byKey(pairs);
  }

  /** `{ ownerDiscordNames }` for explicit `key → userId` pairs. */
  async byKey(
    pairs: ReadonlyMap<string, number>,
  ): Promise<OwnerDiscordNamesSection> {
    if (pairs.size === 0) return {};
    return namesByKey(pairs, await this.resolve([...pairs.values()]));
  }
}
