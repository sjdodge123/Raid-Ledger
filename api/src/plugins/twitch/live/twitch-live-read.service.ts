import { Inject, Injectable } from '@nestjs/common';
import { and, inArray, isNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import {
  buildStreamLinkUrl,
  type TwitchLiveResponse,
} from '@raid-ledger/contract';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { SettingsService } from '../../../settings/settings.service';
import { activeUsersFilter } from '../../../users/users-active.helpers';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import { TwitchAppTokenService } from './twitch-app-token.service';
import { readLiveFixture } from './twitch-live-fixture.helpers';
import { TwitchLivePollService } from './twitch-live-poll.service';

const OFF: TwitchLiveResponse = { enabled: false, data: [] };

/**
 * ROK-2410 — what `GET /plugins/twitch/live` answers. Plugin inactive → OFF.
 * No credentials → OFF, EXCEPT in DEMO_MODE when the fixture hash holds an
 * entry: then `enabled: true` with the fixture alone (CI and fleet envs have
 * no Twitch keys, and the Playwright badge test needs the badge on).
 * Users deactivated or banned since the last tick are dropped here (one
 * `inArray` query), so the route is never up to 300 s stale on them.
 */
@Injectable()
export class TwitchLiveReadService {
  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly registry: PluginRegistryService,
    private readonly tokens: TwitchAppTokenService,
    private readonly poll: TwitchLivePollService,
    private readonly settings: SettingsService,
  ) {}

  async read(): Promise<TwitchLiveResponse> {
    if (!this.registry.isActive(TWITCH_PLUGIN_ID)) return OFF;
    const fixture = (await this.isDemoMode())
      ? await readLiveFixture(this.redis)
      : [];
    const hasCredentials = await this.tokens.hasCredentials();
    if (!hasCredentials && fixture.length === 0) return OFF;
    const logins = new Map<number, string>();
    if (hasCredentials) {
      const snapshot = await this.poll.getLiveSnapshot();
      for (const e of snapshot?.entries ?? []) logins.set(e.userId, e.login);
    }
    for (const f of fixture) logins.set(f.userId, f.login);
    const visible = await this.activeUserIds([...logins.keys()]);
    const data = [...logins]
      .filter(([userId]) => visible.has(userId))
      .sort(([a], [b]) => a - b)
      .map(([userId, login]) => ({
        userId,
        url: buildStreamLinkUrl('twitch', encodeURIComponent(login)),
      }));
    return { enabled: true, data };
  }

  /** Same double check as `DemoModeGuard`: env AND the DB setting. */
  private async isDemoMode(): Promise<boolean> {
    if (process.env.DEMO_MODE !== 'true') return false;
    return this.settings.getDemoMode();
  }

  /** The ids that are still neither deactivated nor banned. */
  private async activeUserIds(ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const u = schema.users;
    const rows = await this.db
      .select({ id: u.id })
      .from(u)
      .where(and(inArray(u.id, ids), activeUsersFilter(), isNull(u.bannedAt)));
    return new Set(rows.map((r) => r.id));
  }
}
