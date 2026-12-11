/**
 * ROK-2143: admin-triggered background import of classic dungeon quest data
 * from the Blizzard WoW: Forever API into the `wow_dungeon_quest_blizzard`
 * overlay. Started by the admin button, automatically when the overlay is
 * empty, and weekly (ROK-2162, `ForeverQuestAutoImportService`). One run at a
 * time (in-memory flag + the persisted `running` marker) whatever the trigger;
 * the report lives in a plugin setting.
 */
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { OnEvent } from '@nestjs/event-emitter';
import * as Sentry from '@sentry/nestjs';
import { randomUUID } from 'node:crypto';
import { isNotNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { ForeverQuestImportTrigger } from '@raid-ledger/contract';
import { bestEffortInit } from '../../../common/lifecycle.util';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import { SettingsService } from '../../../settings/settings.service';
import { PLUGIN_EVENTS } from '../../plugin-host/plugin-manifest.interface';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { BlizzardAuthService } from '../blizzard-auth.service';
import { DungeonQuestsService } from '../dungeon-quests.service';
import { WOW_FOREVER_QUEST_IMPORT_STATUS_KEY } from '../forever.settings';
import { attunementExtraQuestIds } from '../data/forever-attunements';
import { WOW_COMMON_MANIFEST } from '../manifest';
import { listStaleQuestIds, upsertBlizzardQuests } from './blizzard-quest.repo';
import {
  FOREVER_QUEST_IMPORT_OFF_MESSAGE,
  isForeverQuestImportEnabled,
} from './forever-quest-import-switch';
import {
  QuestImportCrawl,
  type QuestImportDeps,
} from './forever-quest-import.crawl';
import {
  isDeadRunningMarker,
  isLiveRunningMarker,
} from './forever-quest-import.markers';
import {
  FOREVER_QUEST_IMPORT_FETCH_TIMEOUT_MS,
  FOREVER_QUEST_IMPORT_REGION,
  FOREVER_QUEST_IMPORT_SENTRY_CONTEXT,
  ForeverQuestImportReportSchema,
  QuestImportAbort,
  emptyQuestImportReport,
  markQuestImportInterrupted,
  pushQuestImportError,
  type ForeverQuestImportReport,
} from './forever-quest-import.report';

export { isDeadRunningMarker, isLiveRunningMarker };

type Db = PostgresJsDatabase<typeof schema>;

export const FOREVER_QUEST_IMPORT_UNCONFIGURED_MESSAGE =
  'Blizzard API credentials are not configured. Add them on the Blizzard plugin page, then run the quest import again.';
export const FOREVER_QUEST_IMPORT_RUNNING_MESSAGE =
  'A WoW: Forever quest import is already running';
/** Machine code on the busy 409 only, so the web tells it from the unconfigured 409. */
export const FOREVER_QUEST_IMPORT_RUNNING_CODE = 'FOREVER_QUEST_IMPORT_RUNNING';

function runningConflict(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    message: FOREVER_QUEST_IMPORT_RUNNING_MESSAGE,
    code: FOREVER_QUEST_IMPORT_RUNNING_CODE,
  });
}

@Injectable()
export class ForeverQuestImportService implements OnModuleInit {
  private readonly logger = new Logger(ForeverQuestImportService.name);
  private busy = false;
  private active: ForeverQuestImportReport | null = null;
  private inFlight: Promise<void> | null = null;

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly auth: BlizzardAuthService,
    private readonly quests: DungeonQuestsService,
    private readonly adapterHost: HttpAdapterHost,
    private readonly registry: PluginRegistryService,
  ) {}

  /**
   * A boot never has a run of its own, so a stored `running` report is a run
   * the last process died in: settle it as `failed` (prod runs one instance).
   * Blizzard off: no report read at boot — activation settles it (ROK-2450).
   */
  async onModuleInit(): Promise<void> {
    if (!this.registry.isActive(WOW_COMMON_MANIFEST.id)) return;
    await this.settleLeftoverRun();
  }

  /**
   * Blizzard turned on after a boot that skipped the settle (ROK-2450). Unless
   * this process is running an import, a stored `running` marker is a dead
   * run, so `start()` no longer answers 409 for up to the stale cut-off.
   */
  @OnEvent(PLUGIN_EVENTS.ACTIVATED)
  async onPluginActivated({ slug }: { slug: string }): Promise<void> {
    if (slug !== WOW_COMMON_MANIFEST.id || this.busy) return;
    if (!this.registry.isActive(WOW_COMMON_MANIFEST.id)) return;
    await this.settleLeftoverRun();
  }

  /** `install()` inserts the row already active and emits only INSTALLED. */
  @OnEvent(PLUGIN_EVENTS.INSTALLED)
  async onPluginInstalled(payload: { slug: string }): Promise<void> {
    await this.onPluginActivated(payload);
  }

  /** The run in progress (the integration spec awaits it); null when idle. */
  get currentRun(): Promise<void> | null {
    return this.inFlight;
  }

  /** Pause between requests — a method so the integration spec can stub it. */
  pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * The live report while running, else the last stored one (or `idle`). A
   * stored `running` marker past the stale cut-off reads (and is saved) as
   * `failed`, so the panel never polls a dead run forever.
   */
  async getStatus(): Promise<ForeverQuestImportReport> {
    if (this.active) return this.active;
    const stored = await this.readReport();
    if (!stored) return emptyQuestImportReport();
    if (isDeadRunningMarker(stored, this.busy, new Date())) {
      return this.settleInterrupted(stored);
    }
    return stored;
  }

  /**
   * Start a run in the background and return its `running` report.
   * @throws ForbiddenException kill switch off; ConflictException unconfigured / already running.
   */
  async start(
    trigger: ForeverQuestImportTrigger = 'manual',
  ): Promise<ForeverQuestImportReport> {
    if (this.busy) throw runningConflict();
    this.busy = true;
    try {
      const report = await this.prepare(trigger);
      this.active = report;
      this.inFlight = this.execute(report).finally(() => {
        this.active = null;
        this.inFlight = null;
        this.busy = false;
      });
      return report;
    } catch (err: unknown) {
      this.busy = false;
      throw err;
    }
  }

  private async prepare(
    trigger: ForeverQuestImportTrigger,
  ): Promise<ForeverQuestImportReport> {
    if (!(await isForeverQuestImportEnabled(this.settings))) {
      throw new ForbiddenException(FOREVER_QUEST_IMPORT_OFF_MESSAGE);
    }
    if (!(await this.settings.isBlizzardConfigured())) {
      throw new ConflictException(FOREVER_QUEST_IMPORT_UNCONFIGURED_MESSAGE);
    }
    const previous = await this.settleOrRefuse(await this.readReport());
    const startedAt = new Date().toISOString();
    const report: ForeverQuestImportReport = {
      ...emptyQuestImportReport(),
      status: 'running',
      runId: randomUUID(),
      startedAt,
      trigger,
      lastAutoRunAt:
        trigger === 'manual' ? (previous?.lastAutoRunAt ?? null) : startedAt,
    };
    await this.persist(report);
    return report;
  }

  private async execute(report: ForeverQuestImportReport): Promise<void> {
    const runId = report.runId ?? randomUUID();
    try {
      await new QuestImportCrawl(await this.buildDeps(runId), report).run();
      report.staleQuestIds = await listStaleQuestIds(this.db, runId);
      report.status = 'succeeded';
    } catch (err: unknown) {
      this.recordFailure(report, err);
    }
    report.finishedAt = new Date().toISOString();
    this.logger.log(
      `Forever quest import ${report.status}: ${JSON.stringify(report.counts)}`,
    );
    await this.persist(report).catch((err: unknown) => {
      this.logger.error(
        `Forever quest import report not saved: ${String(err)}`,
      );
    });
    // Quest Prep's 24h cache would hide the new rows (clearCache never throws).
    if (report.counts.upserted > 0) await this.quests.clearCache();
  }

  private async buildDeps(runId: string): Promise<QuestImportDeps> {
    const region = FOREVER_QUEST_IMPORT_REGION;
    const token = await this.auth.getAccessToken(region);
    return {
      region,
      runId,
      knownQuests: await this.loadKnownQuests(),
      extraQuestIds: attunementExtraQuestIds(),
      fetchJson: async (url) => {
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(FOREVER_QUEST_IMPORT_FETCH_TIMEOUT_MS),
        });
        const body: unknown = res.ok ? await res.json() : null;
        return { status: res.status, body };
      },
      pause: (ms) => this.pause(ms),
      isEnabled: () => isForeverQuestImportEnabled(this.settings),
      saveQuest: async (row) => {
        await upsertBlizzardQuests(this.db, [row]);
      },
    };
  }

  /** Bundled classic quests: quest id → dungeon instance id. */
  private async loadKnownQuests(): Promise<Map<number, number>> {
    const t = schema.wowClassicDungeonQuests;
    const rows = await this.db
      .select({ questId: t.questId, instanceId: t.dungeonInstanceId })
      .from(t)
      .where(isNotNull(t.dungeonInstanceId));
    const out = new Map<number, number>();
    for (const r of rows)
      if (r.instanceId !== null) out.set(r.questId, r.instanceId);
    return out;
  }

  /** `failed` + the error line; Sentry for anything but the kill switch. */
  private recordFailure(report: ForeverQuestImportReport, err: unknown): void {
    report.status = 'failed';
    const msg = err instanceof Error ? err.message : String(err);
    pushQuestImportError(report, msg);
    this.logger.warn(`Forever quest import failed: ${msg}`);
    if (
      err instanceof QuestImportAbort &&
      msg === FOREVER_QUEST_IMPORT_OFF_MESSAGE
    )
      return;
    Sentry.captureException(err, {
      tags: { context: FOREVER_QUEST_IMPORT_SENTRY_CONTEXT },
      extra: { runId: report.runId, counts: report.counts },
    });
  }

  /**
   * Settle a stored `running` report no run of ours is behind. Only the HTTP
   * server does this: a script building AppModule through
   * `createApplicationContext` (no adapter) runs beside the live server and
   * must not fail the server's in-progress run.
   */
  private async settleLeftoverRun(): Promise<void> {
    if (!this.isHttpServer()) return;
    await bestEffortInit(
      'ForeverQuestImportService: settle an interrupted run',
      this.logger,
      async () => {
        const stored = await this.readReport();
        if (stored?.status === 'running' && !this.busy) {
          await this.settleInterrupted(stored);
        }
      },
    );
  }

  /**
   * ROK-2450 (Codex P2): `start()` got past the busy flag, so on the HTTP
   * server a stored `running` marker is a dead run (one instance, see
   * `onModuleInit`): settle it here, not only in the ACTIVATED listener the
   * registry does not await. A script context (no adapter) keeps the 409.
   */
  private async settleOrRefuse(
    previous: ForeverQuestImportReport | null,
  ): Promise<ForeverQuestImportReport | null> {
    if (previous?.status !== 'running') return previous;
    if (this.isHttpServer()) return this.settleInterrupted(previous);
    if (isLiveRunningMarker(previous, new Date())) throw runningConflict();
    return previous;
  }

  private isHttpServer(): boolean {
    const adapter: unknown = this.adapterHost.httpAdapter;
    return adapter !== undefined && adapter !== null;
  }

  private async readReport(): Promise<ForeverQuestImportReport | null> {
    const raw = await this.settings.get(WOW_FOREVER_QUEST_IMPORT_STATUS_KEY);
    if (!raw) return null;
    try {
      const parsed = ForeverQuestImportReportSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private async settleInterrupted(
    stored: ForeverQuestImportReport,
  ): Promise<ForeverQuestImportReport> {
    const settled = markQuestImportInterrupted(stored, new Date());
    await this.persist(settled);
    this.logger.warn(`Forever quest import ${stored.runId} was interrupted`);
    return settled;
  }

  private persist(report: ForeverQuestImportReport): Promise<void> {
    return this.settings.set(
      WOW_FOREVER_QUEST_IMPORT_STATUS_KEY,
      JSON.stringify(report),
    );
  }
}
