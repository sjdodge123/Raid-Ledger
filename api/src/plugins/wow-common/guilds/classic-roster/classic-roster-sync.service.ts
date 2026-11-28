import { Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { BlizzardRosterStatus } from '@raid-ledger/contract';
import { DrizzleAsyncProvider } from '../../../../drizzle/drizzle.module';
import * as schema from '../../../../drizzle/schema';
import { SettingsService } from '../../../../settings/settings.service';
import { flagRosterChange } from '../../addon-import/addon-import-guild.flag';
import { BlizzardNotConfiguredError } from '../../blizzard-not-configured.error';
import { RosterInsightsCache } from '../roster-insights/roster-insights.cache';
import { BlizzardClassicGuildClient } from './classic-guild.client';
import type { ClassicGuildTarget } from './classic-guild.fetch';
import { syncClassicGuildSummary } from './classic-guild-summary.apply';
import {
  isClassicRosterHub,
  isClassicRosterPrefix,
} from './classic-roster.gate';
import { isClassicRosterSyncEnabled } from './classic-roster.switch';
import {
  applyClassicRoster,
  type ClassicApplyResult,
  type ClassicSyncGuild,
} from './classic-roster.tx';

/** One Classic sync's outcome (spec error matrix; L4 maps it to HTTP). */
export type ClassicRosterSyncResult =
  | {
      status:
        | 'skipped'
        | 'disabled'
        | 'not_found'
        | 'unavailable'
        | 'rate_limited'
        | 'skipped_empty'
        | 'stale'
        | 'superseded';
    }
  | { status: 'ok'; updated: number; inserted: number; departed: number }
  /** D9: Blizzard named a different guild id; nothing written, status `error`. */
  | { status: 'mismatch'; reason: string };

/** A syncable Classic hub: its apply identity and its fetch target. */
interface ClassicSyncTarget {
  guild: ClassicSyncGuild;
  fetch: ClassicGuildTarget;
}

type Db = PostgresJsDatabase<typeof schema>;

/** Outcomes after which the summary is not fetched (D9 / slug moved / 429). */
const NO_SUMMARY_AFTER = new Set(['mismatch', 'superseded', 'rate_limited']);

/**
 * ROK-2266 — `syncClassicGuildRoster(guildId)`: pull one realmed Classic
 * guild's roster from Blizzard and apply it like the Forever sync (soft
 * removal at one instant T, same lock, dings, mass-removal flag), then store
 * its summary facts. 403 → `unavailable` (no Sentry, switch untouched); 429
 * exhausted → `rate_limited` (status untouched); missing keys rethrow
 * `BlizzardNotConfiguredError` untouched (503); any other failure records
 * `error`, reports to Sentry and is RETHROWN (route → 502, cron logs it).
 */
@Injectable()
export class ClassicRosterSyncService {
  private readonly logger = new Logger(ClassicRosterSyncService.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly client: BlizzardClassicGuildClient,
    private readonly settings: SettingsService,
    private readonly insightsCache: RosterInsightsCache,
  ) {}

  /**
   * Sync one Classic hub.
   * @param guildId - `guilds.id`.
   * @throws BlizzardNotConfiguredError (nothing written) or the fetch/apply
   *   error after recording status `error`.
   */
  async syncClassicGuildRoster(
    guildId: number,
  ): Promise<ClassicRosterSyncResult> {
    const target = await this.loadTarget(guildId);
    if (target === null) return { status: 'skipped' };
    if (!(await isClassicRosterSyncEnabled(this.settings))) {
      return { status: 'disabled' };
    }
    try {
      const res = await this.syncRoster(target);
      if (!NO_SUMMARY_AFTER.has(res.status)) await this.syncSummary(target);
      return res;
    } catch (err: unknown) {
      if (err instanceof BlizzardNotConfiguredError) throw err;
      await this.recordFailure(target.guild, err);
      throw err;
    }
  }

  /** A syncable Classic hub (gate D2/D3 on the game row's prefix), else null. */
  private async loadTarget(guildId: number): Promise<ClassicSyncTarget | null> {
    const g = schema.guilds;
    const [row] = await this.db
      .select({ guild: g, prefix: schema.games.apiNamespacePrefix })
      .from(g)
      .innerJoin(schema.games, eq(schema.games.id, g.gameId))
      .where(eq(g.id, guildId))
      .limit(1);
    if (row === undefined || !isClassicRosterHub(row.guild, row.prefix)) {
      return null;
    }
    const { id, gameId, region, nameKey, realmSlug, guildSlug } = row.guild;
    const prefix = row.prefix;
    if (realmSlug === null || guildSlug === null) return null;
    if (!isClassicRosterPrefix(prefix)) return null;
    return {
      guild: { id, gameId, region, nameKey, realmSlug, guildSlug },
      fetch: { region, realmSlug, guildSlug, prefix },
    };
  }

  /** Fetch OUTSIDE the transaction; apply only a non-empty 200. */
  private async syncRoster(
    target: ClassicSyncTarget,
  ): Promise<ClassicRosterSyncResult> {
    const id = target.guild.id;
    const out = await this.client.fetchRoster(target.fetch);
    if (out.kind === 'rate_limited') {
      this.logger.warn(`Classic roster sync rate limited for guild ${id}`);
      return { status: 'rate_limited' };
    }
    if (out.kind === 'not_found' || out.kind === 'unavailable') {
      await this.writeStatus(id, out.kind);
      return { status: out.kind };
    }
    if (out.value.members.length === 0) {
      await this.writeStatus(id, 'skipped_empty');
      return { status: 'skipped_empty' };
    }
    const now = new Date();
    const res = await this.db.transaction((tx) =>
      applyClassicRoster(tx, target.guild, out.value, now),
    );
    return this.afterCommit(target.guild, res);
  }

  /** Post-commit side effects — never inside the transaction. */
  private async afterCommit(
    guild: ClassicSyncGuild,
    res: ClassicApplyResult,
  ): Promise<ClassicRosterSyncResult> {
    const refusal = res.refusal;
    if (refusal?.kind === 'mismatch') {
      return this.recordMismatch(guild, refusal.reason);
    }
    if (refusal !== null) return { status: refusal.kind };
    this.insightsCache.invalidateGuild(guild.id);
    if (res.flag) {
      await flagRosterChange(this.db, null, res.flag, this.logger);
    }
    const { updated, inserted, departed } = res;
    return { status: 'ok', updated, inserted, departed };
  }

  /** Ruling 5 — never throws, never changes the roster result. */
  private async syncSummary(target: ClassicSyncTarget): Promise<void> {
    const { id, region, realmSlug, guildSlug } = target.guild;
    await syncClassicGuildSummary(
      this.db,
      () => this.client.fetchSummary(target.fetch),
      { id, region, realmSlug, guildSlug },
      this.logger,
    );
  }

  /** Status only — `blizzard_roster_synced_at` moves on an applied sync. */
  private async writeStatus(
    guildId: number,
    status: BlizzardRosterStatus,
  ): Promise<void> {
    await this.db
      .update(schema.guilds)
      .set({ blizzardRosterStatus: status, updatedAt: new Date() })
      .where(eq(schema.guilds.id, guildId));
  }

  /** Status `error` + Sentry (tags only — never the token or the body). */
  private async recordFailure(
    guild: ClassicSyncGuild,
    err: unknown,
  ): Promise<void> {
    Sentry.captureException(err, {
      tags: { guildId: String(guild.id), region: guild.region },
    });
    const msg = err instanceof Error ? err.message : 'Unknown error';
    this.logger.warn(
      `Classic roster sync failed for guild ${guild.id}: ${msg}`,
    );
    try {
      await this.writeStatus(guild.id, 'error');
    } catch (e: unknown) {
      const m = e instanceof Error ? e.message : 'Unknown error';
      this.logger.warn(
        `Could not record Classic sync error for ${guild.id}: ${m}`,
      );
    }
  }

  /** D9 — refused roster: status `error`, one Sentry issue per guild. */
  private async recordMismatch(
    guild: ClassicSyncGuild,
    reason: string,
  ): Promise<ClassicRosterSyncResult> {
    this.logger.warn(
      `Classic roster sync refused for guild ${guild.id}: ${reason}`,
    );
    Sentry.captureMessage('Classic roster guild id mismatch', {
      level: 'warning',
      tags: { guildId: String(guild.id), region: guild.region },
      fingerprint: ['classic-roster-guild-id-mismatch', String(guild.id)],
    });
    await this.writeStatus(guild.id, 'error');
    return { status: 'mismatch', reason };
  }
}
