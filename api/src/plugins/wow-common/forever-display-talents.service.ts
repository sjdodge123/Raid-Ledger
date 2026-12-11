/**
 * ROK-1744: read-path resolver for WoW: Forever talents. Builds the displayed
 * `ForeverTalentsDto` from the character's LedgerLink `char` snapshot.
 * ROK-2110: stored Blizzard talents are converted to the same DTO
 * (`source: 'blizzard'`). ROK-2138 D9: whenever they convert they win,
 * whatever the dates; the addon talents only fill the gap when there are no
 * (convertible) Blizzard talents. Blizzard-only for now — the addon's
 * maxRanks / node positions are not merged onto the Blizzard nodes (OQ-3).
 * Read-only on `characters`; `undefined` means "keep the stored talents".
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { ForeverTalentsDto } from '@raid-ledger/contract';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import type { DisplayTalentsRow } from '../plugin-host/extension-points';
import { loadForeverCharSnapshot } from './forever-char-snapshot.query';
import { snapshotToForeverTalents } from './forever-talents.adapter';
import { blizzardToForeverTalents } from './forever-blizzard-talents.adapter';
import {
  originsDeviate,
  talentOrigins,
  toNodeInputs,
} from './forever-display-talents.helpers';
import type { ForeverTalentNodeInput } from './forever-talents.adapter';

const FOREVER_VARIANT = 'wow_forever';

@Injectable()
export class ForeverDisplayTalentsService {
  private readonly logger = new Logger(ForeverDisplayTalentsService.name);
  /** Origin sets already warned about (one warning per set per process). */
  private readonly warnedOrigins = new Set<string>();
  /** `characterId:nodeIds` drop sets already warned about (resolve runs per page view). */
  private readonly warnedDrops = new Set<string>();

  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
  ) {}

  /** @returns the addon or Blizzard talents, or undefined for "no opinion". */
  async resolve(
    row: DisplayTalentsRow,
  ): Promise<ForeverTalentsDto | undefined> {
    if (row.gameVariant && row.gameVariant !== FOREVER_VARIANT) return;
    if (row.gameVariant === FOREVER_VARIANT) {
      const blizzard = blizzardToForeverTalents(row.talents, row.lastSyncedAt);
      if (blizzard) return blizzard;
    }
    return this.fromSnapshot(row.id);
  }

  /** The addon snapshot's talents; undefined for none, or when every node was invalid. */
  private async fromSnapshot(
    characterId: string,
  ): Promise<ForeverTalentsDto | undefined> {
    const snapshot = await loadForeverCharSnapshot(this.db, characterId);
    if (!snapshot) return undefined;
    const talents = snapshot.data.talents;
    const nodes = toNodeInputs(talents?.nodes);
    if (nodes.length === 0) return undefined;
    this.warnOnOriginDeviation(characterId, nodes);
    const dto = snapshotToForeverTalents(
      {
        capturedAt: snapshot.capturedAt.toISOString(),
        ...(talents.configId !== undefined
          ? { configId: talents.configId }
          : {}),
        ...(talents.importString !== undefined
          ? { importString: talents.importString }
          : {}),
        nodes,
      },
      (dropped) => this.warnOnDroppedNodes(characterId, dropped),
    );
    // Every node dropped as invalid: keep the no-data fallback, not an empty tree.
    return dto.nodes.length > 0 ? dto : undefined;
  }

  /** One warning per character and drop set per process, not per page view. */
  private warnOnDroppedNodes(characterId: string, nodeIds: number[]): void {
    const key = `${characterId}:${nodeIds.join(',')}`;
    if (this.warnedDrops.has(key)) return;
    this.warnedDrops.add(key);
    this.logger.warn(
      `Dropped ${nodeIds.length} invalid talent node(s) for character ${characterId}: ${nodeIds.join(', ')}`,
    );
  }

  /** Druid ruling: warn (never bail) when a class's origins deviate. */
  private warnOnOriginDeviation(
    characterId: string,
    nodes: ForeverTalentNodeInput[],
  ): void {
    const origins = talentOrigins(nodes);
    const key = origins.join('/');
    if (!originsDeviate(origins) || this.warnedOrigins.has(key)) return;
    this.warnedOrigins.add(key);
    this.logger.warn(
      `Talent sub-tree origins ${key} for character ${characterId} differ from 1020/5020/9080`,
    );
  }
}
