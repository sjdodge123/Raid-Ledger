import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { GuildBlizzardRosterSyncResult } from '@raid-ledger/contract';
import { and, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DrizzleAsyncProvider } from '../../../../drizzle/drizzle.module';
import * as schema from '../../../../drizzle/schema';
import { SettingsService } from '../../../../settings/settings.service';
import { BlizzardNotConfiguredError } from '../../blizzard-not-configured.error';
import { BlizzardClassicGuildClient } from './classic-guild.client';
import {
  CLASSIC_ROSTER_PREFIXES,
  isClassicRosterHub,
} from './classic-roster.gate';
import {
  assertClassicRosterSyncEnabled,
  isClassicRosterSyncEnabled,
} from './classic-roster.switch';
import {
  ClassicRosterSyncService,
  type ClassicRosterSyncResult,
} from './classic-roster-sync.service';
import {
  countClassicResult,
  emptyClassicTally,
  toClassicHttpOutcome,
  type ClassicRosterSyncTally,
} from './classic-roster-sync.outcome';

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Classic guild ids whose roster sync is running right now — shared by the
 * cron run and the manual Sync now (409). Separate from the Forever set.
 */
export const RUNNING_CLASSIC_ROSTER_SYNCS = new Set<number>();

/** D6: pause between two guilds of one cron run (2 calls per guild). */
export const CLASSIC_SYNC_GAP_MS = 250;

/**
 * Ruling 9 — consecutive guilds whose D5 backoff ran out (still 429) before
 * the run stops; the rest are skipped until the next run.
 */
export const CLASSIC_RATE_LIMIT_STOP_AFTER = 2;

/**
 * Linear AC — a per-guild 403 (`unavailable`) is backed off: the cron skips
 * the hub until this long after the status was written (`updated_at`).
 * Sync now still tries it.
 */
export const CLASSIC_UNAVAILABLE_BACKOFF_MS = 24 * 60 * 60 * 1000;

/**
 * ROK-2266 — the 6-hourly Classic guild roster cron (`run`, registered by
 * `WowCronRegistrar` as `classic-guild-roster-sync`) and the manual Sync now
 * (`syncNow`), both over `ClassicRosterSyncService`. Forever's job is a
 * separate class and never runs Classic hubs.
 */
@Injectable()
export class ClassicRosterSyncJob {
  private readonly logger = new Logger(ClassicRosterSyncJob.name);
  private isSyncing = false;

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly sync: ClassicRosterSyncService,
    private readonly client: BlizzardClassicGuildClient,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Cron handler: every due Classic guild, sequentially; one failure never
   * stops the loop. Switch and Blizzard keys are read once per run (D7/D11).
   * @returns the tally, or null when skipped (overlap / switch off / no keys).
   */
  async run(): Promise<ClassicRosterSyncTally | null> {
    if (this.isSyncing) {
      this.logger.warn('Classic roster sync already in progress, skipping');
      return null;
    }
    this.isSyncing = true;
    try {
      if (!(await isClassicRosterSyncEnabled(this.settings))) {
        this.logger.log('Classic roster sync skipped: switch is off');
        return null;
      }
      if (!(await this.client.isConfigured())) {
        this.logger.log('Classic roster sync skipped: Blizzard not configured');
        return null;
      }
      const tally = await this.syncAll(await this.listDueClassicGuildIds());
      this.logger.log(`Classic roster sync complete: ${JSON.stringify(tally)}`);
      return tally;
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * D3 — Classic `wow_guild`s (game prefix ∈ {@link CLASSIC_ROSTER_PREFIXES})
   * with a realm and a guild slug, not hidden, not `disbanded`, not inside
   * the `unavailable` back-off, least-recently synced first.
   * @param now - The run's clock (injectable for specs).
   */
  async listDueClassicGuildIds(now = new Date()): Promise<number[]> {
    const g = schema.guilds;
    const backoffEnd = new Date(now.getTime() - CLASSIC_UNAVAILABLE_BACKOFF_MS);
    const rows = await this.db
      .select({ id: g.id })
      .from(g)
      .innerJoin(schema.games, eq(schema.games.id, g.gameId))
      .where(
        and(
          eq(g.kind, 'wow_guild'),
          inArray(schema.games.apiNamespacePrefix, [
            ...CLASSIC_ROSTER_PREFIXES,
          ]),
          sql`coalesce(trim(${g.realmSlug}), '') <> ''`,
          sql`coalesce(trim(${g.guildSlug}), '') <> ''`,
          isNull(g.hiddenAt),
          or(
            isNull(g.blizzardSummaryStatus),
            ne(g.blizzardSummaryStatus, 'disbanded'),
          ),
          or(
            isNull(g.blizzardRosterStatus),
            ne(g.blizzardRosterStatus, 'unavailable'),
            lt(g.updatedAt, backoffEnd),
          ),
        ),
      )
      .orderBy(sql`${g.blizzardRosterSyncedAt} ASC NULLS FIRST`, g.id);
    return rows.map((r) => r.id);
  }

  /**
   * Sequential loop with the D6 gap; a throw was already reported. Stops
   * after {@link CLASSIC_RATE_LIMIT_STOP_AFTER} consecutive rate-limited
   * guilds and tallies the rest as skipped (ruling 9).
   */
  private async syncAll(ids: number[]): Promise<ClassicRosterSyncTally> {
    const tally = emptyClassicTally();
    let throttled = 0;
    for (const [i, id] of ids.entries()) {
      if (throttled >= CLASSIC_RATE_LIMIT_STOP_AFTER) {
        tally.skipped += ids.length - i;
        this.logger.warn('Classic roster sync stopped: Blizzard rate limiting');
        break;
      }
      if (i > 0) await this.pause(CLASSIC_SYNC_GAP_MS);
      const status = await this.syncOneForRun(id, tally);
      throttled = status === 'rate_limited' ? throttled + 1 : 0;
    }
    return tally;
  }

  /** One cron guild: tally it; returns its status (`error` on a throw). */
  private async syncOneForRun(
    id: number,
    tally: ClassicRosterSyncTally,
  ): Promise<ClassicRosterSyncResult['status'] | 'error'> {
    if (RUNNING_CLASSIC_ROSTER_SYNCS.has(id)) {
      tally.skipped += 1;
      return 'skipped';
    }
    try {
      const res = await this.withLock(id, () =>
        this.sync.syncClassicGuildRoster(id),
      );
      countClassicResult(tally, res);
      return res.status;
    } catch (err: unknown) {
      tally.error += 1;
      const msg = err instanceof Error ? err.message : 'Unknown error';
      this.logger.warn(`Classic roster sync of guild ${id} failed: ${msg}`);
      return 'error';
    }
  }

  /**
   * Manual Sync now for one Classic hub (spec API table).
   * @throws ForbiddenException switch off; NotFoundException not a syncable
   *   Classic hub (any Forever hub included); ConflictException running or
   *   superseded; UnprocessableEntityException guild-id mismatch;
   *   ServiceUnavailableException rate limited / keys missing;
   *   BadGatewayException other upstream failure.
   */
  async syncNow(guildId: number): Promise<GuildBlizzardRosterSyncResult> {
    await assertClassicRosterSyncEnabled(this.settings);
    await this.assertSyncable(guildId);
    if (RUNNING_CLASSIC_ROSTER_SYNCS.has(guildId)) {
      throw new ConflictException('A roster sync is already running');
    }
    const res = await this.withLock(guildId, () => this.runOne(guildId));
    const outcome = toClassicHttpOutcome(res);
    return {
      status: outcome.status,
      syncedAt: (await this.readSyncedAt(guildId))?.toISOString() ?? null,
      members: outcome.members,
    };
  }

  /** 404 unless the hub passes the Classic gate (D2/D3). */
  private async assertSyncable(guildId: number): Promise<void> {
    const g = schema.guilds;
    const [row] = await this.db
      .select({ guild: g, prefix: schema.games.apiNamespacePrefix })
      .from(g)
      .innerJoin(schema.games, eq(schema.games.id, g.gameId))
      .where(eq(g.id, guildId))
      .limit(1);
    if (row === undefined || !isClassicRosterHub(row.guild, row.prefix)) {
      throw new NotFoundException('Not a Classic guild with a Blizzard slug');
    }
  }

  private async readSyncedAt(guildId: number): Promise<Date | null> {
    const g = schema.guilds;
    const [row] = await this.db
      .select({ at: g.blizzardRosterSyncedAt })
      .from(g)
      .where(eq(g.id, guildId))
      .limit(1);
    return row?.at ?? null;
  }

  /** Service call; missing keys stay a 503, any other throw becomes a 502. */
  private async runOne(guildId: number): Promise<ClassicRosterSyncResult> {
    try {
      return await this.sync.syncClassicGuildRoster(guildId);
    } catch (err: unknown) {
      if (err instanceof BlizzardNotConfiguredError) throw err;
      throw new BadGatewayException('The Blizzard roster sync failed');
    }
  }

  /** Mark the guild running for the duration of `fn`. */
  private async withLock<T>(guildId: number, fn: () => Promise<T>): Promise<T> {
    RUNNING_CLASSIC_ROSTER_SYNCS.add(guildId);
    try {
      return await fn();
    } finally {
      RUNNING_CLASSIC_ROSTER_SYNCS.delete(guildId);
    }
  }

  /** The D6 gap (public so specs stub it — no real wall-clock wait). */
  pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
