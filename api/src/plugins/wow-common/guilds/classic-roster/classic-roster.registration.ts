/**
 * ROK-2266 — the Classic guild roster sync's Nest classes, spread into
 * `guild-hub.registration` (BlizzardAuthService, SettingsService and
 * RosterInsightsCache are already providers/imports of `WowCommonModule`).
 */
import { BlizzardClassicGuildClient } from './classic-guild.client';
import { ClassicRosterSyncController } from './classic-roster-sync.controller';
import { ClassicRosterSyncJob } from './classic-roster-sync.job';
import { ClassicRosterSyncService } from './classic-roster-sync.service';

/** Client + sync service + cron/manual job. */
export const PROVIDERS = [
  BlizzardClassicGuildClient,
  ClassicRosterSyncService,
  ClassicRosterSyncJob,
];

/** `POST …/classic-roster/sync`. */
export const CONTROLLERS = [ClassicRosterSyncController];
