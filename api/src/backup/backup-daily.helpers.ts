/**
 * Daily-backup orchestration + the retention passes it runs, kept out of
 * backup.service.ts (300-line cap, TDB L3712). Behaviour is unchanged: the
 * service's public methods delegate here one-to-one.
 */
import type { Logger } from '@nestjs/common';

import {
  rotateDailyDir,
  rotateMigrationDir,
  rotateUploadsArchives,
} from './backup-rotation.helpers';
import {
  uploadsArchiveFailure,
  type UploadsArchiveResult,
} from './backup-uploads.helpers';

export const DAILY_RETENTION_DAYS = 30;
/** ROK-1663: newest pre_migration_*.dump snapshots kept (one is written per boot). */
export const MIGRATION_SNAPSHOT_KEEP = 10;
/** ROK-2023 (spec D10b): newest daily uploads archives kept. */
export const UPLOADS_ARCHIVE_KEEP = 7;

type RotationLogger = Pick<Logger, 'log' | 'warn'>;

/** Remove daily backups older than the retention period. */
export function pruneDailyBackups(
  dailyDir: string,
  logger: RotationLogger,
): number {
  const removed = rotateDailyDir(dailyDir, DAILY_RETENTION_DAYS, (m) =>
    logger.warn(m),
  );
  if (removed > 0) logger.log(`Rotated ${removed} backup(s)`);
  return removed;
}

/** Keep the newest MIGRATION_SNAPSHOT_KEEP pre_migration_ dumps (warns, never throws). */
export function pruneMigrationSnapshots(
  migrationDir: string,
  logger: RotationLogger,
): number {
  const removed = rotateMigrationDir(
    migrationDir,
    MIGRATION_SNAPSHOT_KEEP,
    (m) => logger.warn(m),
  );
  if (removed > 0) logger.log(`Pruned ${removed} pre-migration snapshot(s)`);
  return removed;
}

/** Keep the newest UPLOADS_ARCHIVE_KEEP uploads archives (warns, never throws). */
export function pruneUploadsArchives(
  dailyDir: string,
  logger: RotationLogger,
): number {
  const removed = rotateUploadsArchives(dailyDir, UPLOADS_ARCHIVE_KEEP, (m) =>
    logger.warn(m),
  );
  if (removed > 0) logger.log(`Pruned ${removed} uploads archive(s)`);
  return removed;
}

export interface DailyBackupSteps {
  dump: () => Promise<string>;
  archive: (filename: string) => Promise<UploadsArchiveResult>;
  rotations: ReadonlyArray<() => number>;
}

/**
 * One scheduled daily run. ROK-2023 (spec D9): every rotation runs even when
 * the uploads archive failed (a full disk must still free up); only then does
 * a failed archive fail the run. Dump FIRST, then archive (spec D3): queued
 * behind a running one and awaited (a hung tar is killed at its deadline).
 */
export async function runDailyBackupCycle(
  steps: DailyBackupSteps,
): Promise<void> {
  const archive = await steps.archive(await steps.dump());
  for (const rotate of steps.rotations) rotate();
  const failure = uploadsArchiveFailure(archive);
  if (failure) throw new Error(failure);
}
