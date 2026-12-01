import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import * as schema from '../drizzle/schema';
import { CronJobService } from '../cron-jobs/cron-job.service';
import { runAggregateVectors } from './pipelines/aggregate-vectors';
import { runWeeklyIntensityRollup } from './pipelines/weekly-intensity';
import { runBuildCoPlayGraph } from './pipelines/build-co-play-graph';
import {
  findSimilarPlayers,
  getTasteProfile,
  getTasteVectorsForUsers,
  isUserDeactivated,
  type SimilarPlayerRow,
  type TasteProfileResult,
  type TasteVectorRow,
} from './queries/taste-profile-queries';
import {
  isActivityHiddenFromViewer,
  type ActivityViewer,
} from '../users/users-activity-privacy.helpers';

@Injectable()
export class TasteProfileService {
  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    private readonly cronJobService: CronJobService,
  ) {}

  // ─── Cron wrappers ────────────────────────────────────────────

  @Cron('0 30 5 * * *', { name: 'TasteProfileService_aggregateVectors' })
  async aggregateVectorsCron(): Promise<void> {
    await this.cronJobService.executeWithTracking(
      'TasteProfileService_aggregateVectors',
      () => this.aggregateVectors(),
    );
  }

  @Cron('0 45 5 * * *', { name: 'TasteProfileService_buildCoPlayGraph' })
  async buildCoPlayGraphCron(): Promise<void> {
    await this.cronJobService.executeWithTracking(
      'TasteProfileService_buildCoPlayGraph',
      () => this.buildCoPlayGraph(),
    );
  }

  @Cron('0 0 6 * * 0', { name: 'TasteProfileService_weeklyIntensityRollup' })
  async weeklyIntensityRollupCron(): Promise<void> {
    await this.cronJobService.executeWithTracking(
      'TasteProfileService_weeklyIntensityRollup',
      () => this.weeklyIntensityRollup(),
    );
  }

  // ─── Pipeline entry points (also callable by tests) ───────────

  aggregateVectors(): Promise<void> {
    return runAggregateVectors(this.db);
  }

  buildCoPlayGraph(): Promise<void> {
    return runBuildCoPlayGraph(this.db);
  }

  weeklyIntensityRollup(): Promise<void> {
    return runWeeklyIntensityRollup(this.db);
  }

  // ─── Controller-facing queries ────────────────────────────────

  getTasteProfile(userId: number): Promise<TasteProfileResult | null> {
    return getTasteProfile(this.db, userId);
  }

  /** ROK-1260: deactivated targets are hidden from non-admin viewers. */
  isUserDeactivated(userId: number): Promise<boolean> {
    return isUserDeactivated(this.db, userId);
  }

  /** ROK-2377 #35 / ROK-2332: true when `viewer` must not see the activity data. */
  isActivityHiddenFrom(
    targetUserId: number,
    viewer: ActivityViewer,
  ): Promise<boolean> {
    return isActivityHiddenFromViewer(this.db, targetUserId, viewer);
  }

  findSimilarPlayers(
    userId: number,
    limit: number,
  ): Promise<SimilarPlayerRow[]> {
    return findSimilarPlayers(this.db, userId, limit);
  }

  /** Batched vector lookup for Common Ground scoring (ROK-950). */
  getTasteVectorsForUsers(
    userIds: number[],
  ): Promise<Map<number, TasteVectorRow>> {
    return getTasteVectorsForUsers(this.db, userIds);
  }
}
