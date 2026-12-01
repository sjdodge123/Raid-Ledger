import { Injectable, Inject, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import { SettingsService } from '../settings/settings.service';
import type {
  DemoDataStatusDto,
  DemoDataResultDto,
  DemoDataCountsDto,
} from '@raid-ledger/contract';
import { createRng } from './demo-data-generator';
import * as coreH from './demo-data-install-core.helpers';
import * as clearH from './demo-data-clear.helpers';
import {
  makeBatchInsert,
  makeBatchInsertReturning,
} from './demo-data-batch.utils';
import * as orchH from './demo-data-install-orchestrate.helpers';
import { installCommunityLineups } from './demo-data-install-lineups.helpers';
import {
  installPlanningSeeds,
  type PlanningSeedHooks,
} from './demo-data-install-plans.helpers';
import { EVENT_PLANS_QUEUE } from '../events/event-plans.service';
import { removePollCloseJob } from '../events/event-plans-poll-close-job.helpers';
import { GameTimeService } from '../users/game-time.service';
import { TasteProfileService } from '../taste-profile/taste-profile.service';
import { CommunityInsightsService } from '../community-insights/community-insights.service';

@Injectable()
export class DemoDataService {
  private readonly logger = new Logger(DemoDataService.name);

  constructor(
    @Inject(DrizzleAsyncProvider)
    private db: PostgresJsDatabase<typeof schema>,
    private readonly settingsService: SettingsService,
    private readonly tasteProfileService: TasteProfileService,
    private readonly communityInsightsService: CommunityInsightsService,
    // ROK-2350: the demo plans' poll-close jobs + the seeded admin's
    // game-time cache are kept in step with the rows install/clear write.
    @InjectQueue(EVENT_PLANS_QUEUE) private readonly eventPlansQueue: Queue,
    private readonly gameTimeService: GameTimeService,
  ) {}

  async getStatus(): Promise<DemoDataStatusDto> {
    const demoMode = await this.settingsService.getDemoMode();
    const counts = await clearH.getCounts(this.db);
    return { demoMode, ...counts };
  }

  /** @param installerId the admin running the install (gets the game-time seed). */
  async installDemoData(installerId?: number): Promise<DemoDataResultDto> {
    const existing = await clearH.getCounts(this.db);
    if (existing.users > 0) {
      return {
        success: false,
        message:
          'Demo data already exists. Delete it first before reinstalling.',
        counts: existing,
      };
    }
    this.logger.log('Installing demo data (~100 users)...');
    try {
      const counts = await this.performInstall(installerId);
      this.logger.log('Demo data installed');
      this.logger.debug(`Demo data counts: ${JSON.stringify(counts)}`);
      return this.buildInstallResult(true, counts);
    } catch (error) {
      this.logger.error('Failed to install demo data:', error);
      try {
        await this.clearDemoData();
      } catch {
        /* Best-effort */
      }
      return this.buildInstallResult(false, clearH.emptyCounts(), error);
    }
  }

  async clearDemoData(): Promise<DemoDataResultDto> {
    this.logger.log('Clearing demo data...');
    try {
      const countsBefore = await clearH.getCounts(this.db);
      await clearH.performClear(
        this.db,
        this.settingsService,
        this.planningHooks(),
      );
      this.logger.log('Demo data cleared');
      return {
        success: true,
        message: `Demo data deleted: ${countsBefore.users} users, ${countsBefore.events} events removed`,
        counts: countsBefore,
      };
    } catch (error) {
      this.logger.error('Failed to clear demo data:', error);
      return {
        success: false,
        message:
          error instanceof Error ? error.message : 'Failed to clear demo data',
        counts: clearH.emptyCounts(),
      };
    }
  }

  /** Non-DB side effects of the planning seeds (ROK-2350). */
  private planningHooks(): PlanningSeedHooks {
    return {
      removePollCloseJob: (planId) =>
        removePollCloseJob(this.eventPlansQueue, planId),
      invalidateGameTime: (userId) =>
        this.gameTimeService.invalidateUserCache(userId),
    };
  }

  private buildInstallResult(
    success: boolean,
    counts: DemoDataCountsDto,
    error?: unknown,
  ): DemoDataResultDto {
    const message = success
      ? `Demo data installed: ${counts.users} users, ${counts.events} events, ${counts.characters} characters`
      : error instanceof Error
        ? error.message
        : 'Failed to install demo data';
    return { success, message, counts };
  }

  private async performInstall(
    installerId: number | undefined,
  ): Promise<DemoDataCountsDto> {
    const rng = createRng();
    const now = new Date();
    const batchInsert = makeBatchInsert(this.db);
    const batchInsertReturning = makeBatchInsertReturning(this.db);

    const { allUsers, userByName } = await coreH.installUsers(
      batchInsertReturning,
      this.db,
    );
    const allGames = await this.db.select().from(schema.games);
    const gen = coreH.generateAllData(rng, allGames, now);

    const core = await orchH.installCoreEntities(
      this.db,
      batchInsert,
      batchInsertReturning,
      allUsers,
      userByName,
      allGames,
      gen,
    );
    const secondary = await orchH.installSecondaryEntities(
      this.db,
      batchInsert,
      allUsers,
      userByName,
      allGames,
      gen,
    );
    await this.installTail(allUsers, allGames, installerId);
    return { users: allUsers.length, ...core, ...secondary };
  }

  /** Seeds that need the users + games above, then demo mode + taste profiles. */
  private async installTail(
    allUsers: (typeof schema.users.$inferSelect)[],
    allGames: (typeof schema.games.$inferSelect)[],
    installerId: number | undefined,
  ): Promise<void> {
    // ROK-1346: seed community lineups across phases + visibilities so the
    // lineup surfaces (Participants button, voting, decided) are testable in
    // any seeded env.
    await installCommunityLineups(this.db, allUsers, allGames);
    // ROK-2350: event plans in each state + the installer's game-time blocks.
    await installPlanningSeeds(
      this.db,
      this.settingsService,
      { allUsers, allGames, installerId },
      this.planningHooks(),
    );
    await this.settingsService.setDemoMode(true);
    await orchH.runTasteProfileAggregation(
      this.db,
      this.tasteProfileService,
      this.communityInsightsService,
      this.logger,
    );
  }
}
