import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import { DiscordAvatarRefStore } from './discord-avatar-ref.store';
import {
  avatarVersion,
  validDiscordAvatarPair,
  type DiscordAvatarKind,
} from './discord-avatar.url';

/** What the proxy fetches for one key: the stored pair and its current `ver`. */
export interface DiscordAvatarSource {
  discordId: string;
  hash: string;
  ver: string;
}

/**
 * ROK-2420 D1 — resolves a verified `(kind, key)` to the stored Discord pair.
 * Runs only AFTER the signature check. Every value comes from the DB row or
 * the Redis ref, re-validated; null for unknown keys, placeholder ids
 * (`local:`/`unlinked:`) and missing/non-hash avatars.
 */
@Injectable()
export class DiscordAvatarSourceService {
  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    private readonly refs: DiscordAvatarRefStore,
  ) {}

  async resolve(
    kind: DiscordAvatarKind,
    key: string,
  ): Promise<DiscordAvatarSource | null> {
    const pair =
      kind === 'u'
        ? await this.userPair(Number(key))
        : await this.refs.get(key);
    if (!pair) return null;
    return { ...pair, ver: avatarVersion(pair.hash) };
  }

  private async userPair(userId: number) {
    const [row] = await this.db
      .select({
        discordId: schema.users.discordId,
        avatar: schema.users.avatar,
      })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    if (!row) return null;
    return validDiscordAvatarPair(row.discordId, row.avatar);
  }
}
