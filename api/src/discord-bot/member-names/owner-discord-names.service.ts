import { Inject, Injectable } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import { DiscordBotClientService } from '../discord-bot-client.service';
import {
  loadLinkedDiscordUsers,
  pickOwnerDiscordName,
} from './owner-discord-name.helpers';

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
}
