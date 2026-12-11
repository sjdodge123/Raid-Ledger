/**
 * Stored `running` marker predicates for the Forever quest import (moved out
 * of ForeverQuestImportService to hold it under the 300-line cap, ROK-2450).
 */
import {
  FOREVER_QUEST_IMPORT_STALE_RUNNING_MS,
  type ForeverQuestImportReport,
} from './forever-quest-import.report';

/**
 * A stored `running` marker younger than the stale cut-off — treated as a live
 * run (best effort across instances: the check and the write are not atomic).
 */
export function isLiveRunningMarker(
  report: ForeverQuestImportReport | null,
  now: Date,
): boolean {
  if (report?.status !== 'running' || report.startedAt === null) return false;
  const age = now.getTime() - Date.parse(report.startedAt);
  return age < FOREVER_QUEST_IMPORT_STALE_RUNNING_MS;
}

/** A stored `running` marker with no run behind it: not ours, and stale. */
export function isDeadRunningMarker(
  report: ForeverQuestImportReport,
  busy: boolean,
  now: Date,
): boolean {
  return (
    report.status === 'running' && !busy && !isLiveRunningMarker(report, now)
  );
}
