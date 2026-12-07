import {
  Controller,
  Post,
  Get,
  Body,
  Query,
  Request,
  UseGuards,
  HttpCode,
  HttpStatus,
  BadRequestException,
  ForbiddenException,
  Inject,
  InternalServerErrorException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { AdminGuard } from '../auth/admin.guard';
import { DemoModeGuard } from './demo-mode.guard';
import type { AuthenticatedRequest } from '../auth/types';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import * as schema from '../drizzle/schema';
import { SettingsService } from '../settings/settings.service';
import { SlowQueriesService } from '../slow-queries/slow-queries.service';
import { TasteProfileService } from '../taste-profile/taste-profile.service';
import { DEMO_USERNAMES } from './demo-data.constants';
import {
  createRng,
  generateSignalProfiles,
  generateGameActivityRollups,
  generatePlayhistoryInterests,
} from './demo-data-generator';
import {
  installGameActivityRollups,
  installPlayhistoryInterests,
  refreshArchetypesFromCurrentMetrics,
} from './demo-data-install-taste.helpers';
import {
  LinkDiscordSchema,
  EnableNotificationsSchema,
  AwaitProcessingSchema,
  ClearGameTimeConfirmationSchema,
  SeedSlowQueriesLogSchema,
} from './demo-test.schemas';
import { DemoTestService } from './demo-test.service';
import { parseDemoBody } from './demo-test.utils';
import { resetOnboardingForTest as resetOnboardingHelper } from './demo-test-rok1070.helpers';

/**
 * Core/utility test endpoints — DEMO_MODE only (smoke tests).
 * Covers Discord account linking, notification utilities, and queue draining.
 */
@Controller('admin/test')
@SkipThrottle()
@UseGuards(AuthGuard('jwt'), AdminGuard, DemoModeGuard)
export class DemoTestCoreController {
  constructor(
    private readonly demoTestService: DemoTestService,
    private readonly tasteProfileService: TasteProfileService,
    private readonly settingsService: SettingsService,
    private readonly slowQueriesService: SlowQueriesService,
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
  ) {}

  /**
   * Gate — throws if DEMO_MODE is off. Mirrors DemoTestService.assertDemoMode
   * but the check lives here because the rebuild/reseed endpoints live on
   * this controller and the guard must fire BEFORE pipeline calls run.
   */
  private async assertDemoMode(): Promise<void> {
    if (process.env.DEMO_MODE !== 'true') {
      throw new ForbiddenException('Only available in DEMO_MODE');
    }
    const demoMode = await this.settingsService.getDemoMode();
    if (!demoMode) {
      throw new ForbiddenException('Only available in DEMO_MODE');
    }
  }

  /**
   * Link a Discord ID to a user -- DEMO_MODE only (smoke tests). Optional
   * `quietDms: true` mutes the user's Discord DMs in the same transaction.
   */
  @Post('link-discord')
  @HttpCode(HttpStatus.OK)
  async linkDiscordForTest(
    @Body() body: unknown,
  ): Promise<{ success: boolean; user: unknown }> {
    const parsed = parseDemoBody(LinkDiscordSchema, body);
    const user = await this.demoTestService.linkDiscordForTest(
      parsed.userId,
      parsed.discordId,
      parsed.username,
      parsed.quietDms ?? false,
    );
    return { success: true, user };
  }

  /** Enable Discord DM notifications for a user -- DEMO_MODE only. */
  @Post('enable-discord-notifications')
  @HttpCode(HttpStatus.OK)
  async enableDiscordNotificationsForTest(
    @Body() body: unknown,
  ): Promise<{ success: boolean }> {
    const parsed = parseDemoBody(EnableNotificationsSchema, body);
    await this.demoTestService.enableDiscordNotificationsForTest(parsed.userId);
    return { success: true };
  }

  /** Query a user's notifications — DEMO_MODE only (smoke tests). */
  @Get('notifications')
  async getNotificationsForTest(
    @Query('userId') userId: string,
    @Query('type') type?: string,
    @Query('limit') limit?: string,
  ): Promise<unknown[]> {
    const uid = parseInt(userId, 10);
    if (!uid || uid <= 0) throw new BadRequestException('userId required');
    return this.demoTestService.getNotificationsForTest(
      uid,
      type,
      parseInt(limit ?? '20', 10),
    );
  }

  /** Flush the roster notification buffer immediately — DEMO_MODE only. */
  @Post('flush-notification-buffer')
  @HttpCode(HttpStatus.OK)
  async flushNotificationBufferForTest(): Promise<{
    success: boolean;
    flushed: number;
  }> {
    const flushed = await this.demoTestService.flushNotificationBufferForTest();
    return { success: true, flushed };
  }

  /** Wait for pending embed-sync work to land (never deletes jobs) — DEMO_MODE only. */
  @Post('flush-embed-queue')
  @HttpCode(HttpStatus.OK)
  async flushEmbedQueueForTest(): Promise<{ success: boolean }> {
    return this.demoTestService.flushEmbedQueueForTest();
  }

  /** Wait for all BullMQ queues to drain — DEMO_MODE only. */
  @Post('await-processing')
  @HttpCode(HttpStatus.OK)
  async awaitProcessingForTest(
    @Body() body: unknown,
  ): Promise<{ success: boolean }> {
    const parsed = parseDemoBody(AwaitProcessingSchema, body ?? {});
    await this.demoTestService.awaitProcessingForTest(
      parsed.timeoutMs ?? 30_000,
    );
    return { success: true };
  }

  /**
   * Clear game_time_confirmed_at -- DEMO_MODE only (ROK-999). Defaults to the
   * caller; an optional `{ userId }` targets another user so per-project smoke
   * fixture users can be reset without sharing the admin's state.
   */
  @Post('clear-game-time-confirmation')
  @HttpCode(HttpStatus.OK)
  async clearGameTimeConfirmationForTest(
    @Request() req: AuthenticatedRequest,
    @Body() body?: unknown,
  ): Promise<{ success: boolean }> {
    const parsed = parseDemoBody(ClearGameTimeConfirmationSchema, body ?? {});
    await this.demoTestService.clearGameTimeConfirmationForTest(
      parsed.userId ?? req.user.id,
    );
    return { success: true };
  }

  /**
   * Seed a deterministic slow-query digest entry — DEMO_MODE only (ROK-1070).
   *
   * Delegates to the production `SlowQueriesService.appendDigestToLog`,
   * which performs `mkdir -p` then `appendFile` against the shared LOG_DIR
   * resolved by `common/log-dir.ts` (writable temp dir in dev, `/data/logs`
   * volume in prod). ROK-1266: the writer used to swallow IO errors and the
   * endpoint reported `success: true` even when the file was never written —
   * the listing endpoint then returned `{ files: [], total: 0 }` because no
   * file existed at all. We now propagate the failure as a 500 so the smoke
   * test (and any human curl) sees the real reason.
   */
  @Post('seed-slow-queries-log')
  @HttpCode(HttpStatus.OK)
  async seedSlowQueriesLogForTest(
    @Body() body: unknown,
  ): Promise<{ success: boolean; logFilePath: string }> {
    // ROK-1070 Codex review P1: parseDemoBody only validates body shape;
    // gate via the controller's own assertDemoMode (env + DB checks).
    await this.assertDemoMode();
    parseDemoBody(SeedSlowQueriesLogSchema, body ?? {});
    const written = await this.slowQueriesService.appendDigestToLog();
    const logFilePath = this.slowQueriesService.getLogFilePath();
    if (!written) {
      throw new InternalServerErrorException(
        `Failed to write slow-query digest to ${logFilePath}; ` +
          `check LOG_DIR is writable by the API process`,
      );
    }
    return { success: true, logFilePath };
  }

  /**
   * Reset onboarding flags for the authenticated user — DEMO_MODE only
   * (ROK-1070). Used by `onboarding.smoke.spec.ts` so the wizard renders
   * fresh on every run.
   */
  @Post('reset-onboarding')
  @HttpCode(HttpStatus.OK)
  async resetOnboardingForTest(
    @Request() req: AuthenticatedRequest,
  ): Promise<{ success: boolean }> {
    await this.assertDemoMode();
    await resetOnboardingHelper(this.db, req.user.id);
    return { success: true };
  }

  /**
   * Rebuild taste-profile vectors + intensity + archetypes for every user
   * (ROK-1083). Runs aggregate-vectors → weekly-intensity → archetype
   * refresh in the same order the demo installer uses, so existing
   * DB state reflects the latest archetype composition without a full
   * re-install.
   */
  @Post('rebuild-taste-profiles')
  @HttpCode(HttpStatus.OK)
  async rebuildTasteProfilesForTest(): Promise<{
    success: boolean;
    refreshed: number;
  }> {
    await this.assertDemoMode();
    await this.tasteProfileService.aggregateVectors();
    await this.tasteProfileService.weeklyIntensityRollup();
    const refreshed = await refreshArchetypesFromCurrentMetrics(this.db);
    return { success: true, refreshed };
  }

  /**
   * Seed taste-profile signal data (game_activity_rollups +
   * game_interests with playtime) against ALL current users who lack it,
   * then rebuild taste profiles (ROK-1083). Additive — no deletes — so
   * existing real signal data is preserved. Intended for demo
   * environments that predate the ROK-1083 seed code.
   */
  @Post('reseed-taste-profiles')
  @HttpCode(HttpStatus.OK)
  async reseedTasteProfilesForTest(): Promise<{
    success: boolean;
    seededUsers: number;
    refreshed: number;
  }> {
    await this.assertDemoMode();
    const { userByName, igdbIdsByDbId } = await loadDemoMaps(this.db);
    const profiles = await seedDemoSignals(this.db, userByName, igdbIdsByDbId);
    await this.tasteProfileService.aggregateVectors();
    await this.tasteProfileService.weeklyIntensityRollup();
    const refreshed = await refreshArchetypesFromCurrentMetrics(this.db);
    return { success: true, seededUsers: profiles.length, refreshed };
  }
}

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Scoped to DEMO_USERNAMES — real operator accounts (e.g. roknua) are
 * never included in the returned maps, which is the structural guarantee
 * the reseed flow leans on.
 */
async function loadDemoMaps(db: Db): Promise<{
  userByName: Map<string, { id: number }>;
  igdbIdsByDbId: Map<number | null, number>;
}> {
  const users = await db
    .select({ id: schema.users.id, username: schema.users.username })
    .from(schema.users);
  const games = await db
    .select({ id: schema.games.id, igdbId: schema.games.igdbId })
    .from(schema.games);
  const demoSet = new Set<string>(DEMO_USERNAMES as readonly string[]);
  const demoUsers = users.filter((u) => demoSet.has(u.username));
  return {
    userByName: new Map(demoUsers.map((u) => [u.username, { id: u.id }])),
    igdbIdsByDbId: new Map(games.map((g) => [g.igdbId, g.id])),
  };
}

/** Build inline batch-insert (mirrors `demo-data.service.batchInsert`). */
function makeBatchInsert(db: Db) {
  return async (
    table: Parameters<Db['insert']>[0],
    rows: Record<string, unknown>[],
    onConflict?: 'doNothing',
  ) => {
    if (rows.length === 0) return;
    const q = db.insert(table).values(rows);
    await (onConflict === 'doNothing' ? q.onConflictDoNothing() : q);
  };
}

/** Generate + persist signal data for the scoped demo users; returns the
 *  raw profiles so the caller can report `seededUsers`. */
async function seedDemoSignals(
  db: Db,
  userByName: Map<string, { id: number }>,
  igdbIdsByDbId: Map<number | null, number>,
): Promise<ReturnType<typeof generateSignalProfiles>> {
  const rng = createRng();
  const usernames = [...userByName.keys()];
  const profiles = generateSignalProfiles(rng, usernames);
  const activityRollups = generateGameActivityRollups(profiles, new Date());
  const playhistoryInterests = generatePlayhistoryInterests(rng, profiles);
  const batchInsert = makeBatchInsert(db);
  await installGameActivityRollups(
    batchInsert,
    userByName,
    igdbIdsByDbId,
    activityRollups,
  );
  await installPlayhistoryInterests(
    batchInsert,
    userByName,
    igdbIdsByDbId,
    playhistoryInterests,
  );
  return profiles;
}
