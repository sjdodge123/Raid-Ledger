/**
 * ROK-2460 §2a (pure) — which hubs go into a device's LedgerLink inbox and
 * how each becomes a contract entry. Kept: the ROK-2458 switch is on, the
 * hub MOTD is set and the game is behind (D4). An entry the contract refuses
 * (e.g. a control character in a hub name) is dropped, never a 500. More
 * than `LEDGERLINK_INBOX_MAX_GUILDS` keeps the most recently updated hubs.
 */
import {
  LEDGERLINK_INBOX_MAX_GUILDS,
  LedgerlinkInboxEntrySchema,
  ledgerlinkInboxSha256Hex,
  type LedgerlinkInboxEntry,
} from '@raid-ledger/contract';
import type { GameFieldState } from '../guilds/guild-ingame-game-text.helpers';
import { motdSyncState } from '../guilds/guild-motd-sync-state.helpers';

/** One `wow_guild` hub with a profile row, as `findInboxCandidates` reads it. */
export interface InboxCandidateRow {
  id: number;
  region: string;
  name: string;
  sourceName: string | null;
  nameKey: string;
  rawRealm: string | null;
  motd: string | null;
  /** `ingame_motd_updated_at` as microsecond UTC text. */
  motdUpdatedAt: string | null;
  followsEvents: boolean;
  report: GameFieldState;
}

/** An entry the contract refused: the hub id and the Zod issue paths. */
export interface InboxDrop {
  hubGuildId: number;
  paths: string[];
}

export interface InboxSelection {
  guilds: LedgerlinkInboxEntry[];
  invalid: InboxDrop[];
  /** Hub ids left out by the cap (oldest hub update first to go). */
  capped: number[];
}

/** D4: switch on, hub MOTD set, and the game is behind. */
export function isWanted(row: InboxCandidateRow): boolean {
  if (!row.followsEvents || row.motd === null) return false;
  return motdSyncState({
    followsEvents: row.followsEvents,
    hubText: row.motd,
    hubUpdatedAt: row.motdUpdatedAt,
    report: row.report,
  }).inGameBehind;
}

/** Microsecond UTC text → `Date.toISOString()` (ms); null stays null. */
export function toIsoMillis(utc: string | null): string | null {
  if (utc === null) return null;
  const ms = new Date(utc).getTime();
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** The raw entry object, before the contract checks it. */
export function toEntryInput(
  row: InboxCandidateRow,
  motd: string,
): Record<string, unknown> {
  return {
    hubGuildId: row.id,
    region: row.region,
    guildName: row.sourceName ?? row.name,
    guildNameKey: row.nameKey,
    realm: row.rawRealm,
    motd,
    motdSha256: ledgerlinkInboxSha256Hex(motd),
    hubUpdatedAt: toIsoMillis(row.motdUpdatedAt),
  };
}

/** Keep the newest `max` by `hubUpdatedAt` (ties: lower id), then sort by id. */
export function capEntries(
  entries: readonly LedgerlinkInboxEntry[],
  max: number = LEDGERLINK_INBOX_MAX_GUILDS,
): { kept: LedgerlinkInboxEntry[]; capped: number[] } {
  const byRecent = [...entries].sort(
    (a, b) =>
      b.hubUpdatedAt.localeCompare(a.hubUpdatedAt) ||
      a.hubGuildId - b.hubGuildId,
  );
  const kept = byRecent
    .slice(0, max)
    .sort((a, b) => a.hubGuildId - b.hubGuildId);
  const capped = byRecent.slice(max).map((e) => e.hubGuildId);
  return { kept, capped };
}

/** Filter, map, validate each entry, cap, sort by `hubGuildId`. */
export function selectInboxEntries(
  rows: readonly InboxCandidateRow[],
): InboxSelection {
  const valid: LedgerlinkInboxEntry[] = [];
  const invalid: InboxDrop[] = [];
  for (const row of rows.filter(isWanted)) {
    if (row.motd === null) continue;
    const parsed = LedgerlinkInboxEntrySchema.safeParse(
      toEntryInput(row, row.motd),
    );
    if (parsed.success) {
      valid.push(parsed.data);
      continue;
    }
    const paths = parsed.error.issues.map((i) => i.path.join('.'));
    invalid.push({ hubGuildId: row.id, paths });
  }
  const { kept, capped } = capEntries(valid);
  return { guilds: kept, invalid, capped };
}
