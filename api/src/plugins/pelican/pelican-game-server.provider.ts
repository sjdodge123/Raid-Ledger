import { Injectable, Logger } from '@nestjs/common';
import { GameServerCalendarItemSchema } from '@raid-ledger/contract';
import type {
  GameServerCalendarItemDto,
  GameServerStatusDto,
} from '@raid-ledger/contract';
import type { GameServerProvider } from '../plugin-host/extension-points';
import { PELICAN_PLUGIN_ID, PELICAN_PROVIDER_LABEL } from './pelican.constants';
import { PelicanClientFactory } from './pelican-client.factory';
import {
  projectSchedules,
  type ProjectionResult,
} from './pelican-projection.helpers';
import { PelicanSchedulesRepository } from './pelican-schedules.repository';
import { PelicanServersRepository } from './pelican-servers.repository';
import { toStatusDto } from './pelican-state.helpers';

/**
 * Pelican's `GameServerProvider` (ROK-1772, ruling Q2). Every DTO is
 * member-safe: `serverKey` is the opaque DB id and `serverName` is redacted
 * (Q3). Calendar items are the stored schedules projected into windows and
 * markers (ROK-1096) — no uuids, addresses or command payloads.
 */
@Injectable()
export class PelicanGameServerProvider implements GameServerProvider {
  readonly pluginSlug = PELICAN_PLUGIN_ID;
  readonly providerLabel = PELICAN_PROVIDER_LABEL;
  private readonly logger = new Logger(PelicanGameServerProvider.name);

  constructor(
    private readonly repo: PelicanServersRepository,
    private readonly schedules: PelicanSchedulesRepository,
    private readonly clients: PelicanClientFactory,
  ) {}

  /** Windows + markers overlapping `[from, to)` for servable servers (D14). */
  async getCalendarItems(
    range: { from: Date; to: Date },
    gameIds?: number[],
    signal?: AbortSignal,
  ): Promise<GameServerCalendarItemDto[]> {
    const schedules = await this.schedules.listServable(gameIds);
    signal?.throwIfAborted();
    const result = projectSchedules({
      schedules,
      range,
      ...(gameIds !== undefined ? { gameIds } : {}),
    });
    this.logProjection(result);
    return result.items.map((item) => GameServerCalendarItemSchema.parse(item));
  }

  /**
   * Polled servers that have been checked at least once; never-checked are
   * omitted. Nothing while unconfigured — the poll stops, so stored rows would
   * only go stale and read `unknown` (ROK-1776). Both reads are local (DB +
   * settings), so an aborted `signal` just stops the work between them.
   */
  async getStatuses(
    gameIds?: number[],
    signal?: AbortSignal,
  ): Promise<GameServerStatusDto[]> {
    if ((await this.clients.connect()) === null) return [];
    signal?.throwIfAborted();
    const rows = await this.repo.listPollable();
    signal?.throwIfAborted();
    const wanted = gameIds === undefined ? null : new Set(gameIds);
    const now = new Date();
    const out: GameServerStatusDto[] = [];
    for (const row of rows) {
      if (wanted && (row.gameId === null || !wanted.has(row.gameId))) continue;
      const dto = toStatusDto(row, now);
      if (dto) out.push(dto);
    }
    return out;
  }

  /** Ids only — never names, crons or panel payloads. */
  private logProjection(result: ProjectionResult): void {
    const { truncatedServerIds, skipped } = result;
    if (truncatedServerIds.length > 0) {
      this.logger.warn(
        `Pelican projection truncated servers: ${truncatedServerIds.join(', ')}`,
      );
    }
    for (const s of skipped) {
      const schedule =
        s.scheduleId !== undefined ? ` schedule ${s.scheduleId}` : '';
      this.logger.warn(
        `Pelican projection skipped server ${s.serverId}${schedule}: ${s.reason}`,
      );
    }
  }
}
