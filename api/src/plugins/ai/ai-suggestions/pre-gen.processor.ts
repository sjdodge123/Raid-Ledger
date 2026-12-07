/**
 * BullMQ consumer for AI-suggestions pre-generation (ROK-1316).
 *
 * Runs the 10–62s Gemini round-trip in the BACKGROUND so the request
 * thread never blocks. Re-resolves the current voter scope at run time and
 * NO-OPs when a fresh row already exists for the current hash (a voting
 * burst that coalesced to one job, or a read-path enqueue that raced a
 * mutation-path enqueue). Skips lineups not in an active (`building`)
 * phase, and tolerates a deleted lineup without throwing.
 *
 * Telemetry: `AI suggestions pre-gen | lineup=<id> outcome=<o> elapsed=<ms>`.
 */
import { Inject, Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { UnrecoverableError, type Job } from 'bullmq';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import { SettingsService } from '../../../settings/settings.service';
import { LlmService } from '../llm.service';
import { LlmQuotaExhaustedError } from '../llm-errors';
import { AI_SETTING_KEYS } from '../llm.constants';
import { GameTasteService } from '../../../game-taste/game-taste.service';
import { AiQuotaCooldownService } from './quota-cooldown.service';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { AI_MANIFEST } from '../ai-manifest';
import {
  resolveVoterScope,
  type VoterScopeLineup,
} from './voter-scope.helpers';
import {
  findLatestByHash,
  findLatestForLineup,
  isFresh,
  FRESH_TTL_MS,
  EMPTY_TTL_MS,
  pruneOldSuggestions,
} from './cache.helpers';
import { generateAndPersist, type GenerateDeps } from './generate.helpers';
import {
  AI_SUGGESTIONS_PREGEN_QUEUE,
  type AiSuggestionsPreGenJobData,
  type PreGenReason,
} from './pre-gen.queue';

/** Keep the newest N suggestion rows per lineup after a successful write. */
const PRUNE_KEEP = 2;

type Db = PostgresJsDatabase<typeof schema>;

@Processor(AI_SUGGESTIONS_PREGEN_QUEUE)
export class AiSuggestionsPreGenProcessor extends WorkerHost {
  private readonly logger = new Logger(AiSuggestionsPreGenProcessor.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly llmService: LlmService,
    private readonly gameTaste: GameTasteService,
    private readonly quotaCooldown: AiQuotaCooldownService,
    private readonly plugins: PluginRegistryService,
  ) {
    super();
  }

  async process(job: Job<AiSuggestionsPreGenJobData>): Promise<void> {
    // ROK-2399: a job queued before the AI plugin went off does nothing.
    // Checked before `job.data` is read, so no job shape can get past it.
    if (!this.plugins.isActive(AI_MANIFEST.id)) {
      this.logger.log(
        'AI suggestions pre-gen | outcome=skipped_inactive plugin=off',
      );
      return;
    }
    const { lineupId, reason = 'mutation' } = job.data;
    const start = Date.now();
    try {
      const outcome = await this.run(lineupId, reason);
      this.logger.log(
        `AI suggestions pre-gen | lineup=${lineupId} outcome=${outcome} elapsed=${
          Date.now() - start
        }`,
      );
    } catch (err) {
      if (err instanceof LlmQuotaExhaustedError) {
        throw await this.onQuotaExhausted(lineupId, start, err);
      }
      // Emit telemetry, then RE-THROW so BullMQ's attempts/backoff retries
      // a genuine generation failure (LLM timeout, transient DB error).
      // No-op cases (missing/inactive lineup, fresh row) never reach here —
      // `run()` returns a skip outcome instead of throwing.
      this.logger.warn(
        `AI suggestions pre-gen | lineup=${lineupId} outcome=error elapsed=${
          Date.now() - start
        } error=${err instanceof Error ? err.message : String(err)}`,
      );
      throw err;
    }
  }

  /**
   * ROK-1376: quota/spend-cap exhaustion cannot succeed until billing
   * resets. Arm the shared cooldown latch so later jobs skip without
   * dialing the provider, emit a DISTINCT outcome (expected backpressure,
   * not `error`), and return BullMQ's UnrecoverableError so the job fails
   * WITHOUT consuming its remaining attempts (no 3×2-call retry burn).
   */
  private async onQuotaExhausted(
    lineupId: number,
    start: number,
    err: LlmQuotaExhaustedError,
  ): Promise<UnrecoverableError> {
    await this.quotaCooldown.activate();
    this.logger.warn(
      `AI suggestions pre-gen | lineup=${lineupId} outcome=quota_exhausted elapsed=${
        Date.now() - start
      } status=${err.providerStatus} error=${err.message}`,
    );
    return new UnrecoverableError(err.message);
  }

  /** Returns the telemetry outcome string. */
  private async run(lineupId: number, reason: PreGenReason): Promise<string> {
    if (await this.isFeatureDisabled()) return 'skipped_inactive';
    const lineup = await this.loadActiveLineup(lineupId);
    if (!lineup) return 'skipped_inactive';
    const scope = await resolveVoterScope(this.db, lineup);
    const skip = await this.shouldSkip(lineupId, scope.hash, reason);
    if (skip) return skip;
    // ROK-1376: while the quota cooldown is armed every generation attempt
    // is doomed — skip BEFORE dispatching the provider. Checked after the
    // fresh-row guards so their more specific outcomes still win.
    if (await this.quotaCooldown.isActive()) return 'skipped_quota';
    const deps: GenerateDeps = {
      db: this.db,
      settings: this.settings,
      llmService: this.llmService,
      gameTaste: this.gameTaste,
    };
    await generateAndPersist(deps, lineup, scope);
    await pruneOldSuggestions(this.db, lineupId, PRUNE_KEEP);
    return 'generated';
  }

  /**
   * Decide whether to skip generation (returns a telemetry outcome) or
   * proceed (returns null). ROK-1316 r2:
   *   - `mutation` — the voter hash may be unchanged while the nominated-game
   *     set (subtracted from the candidate pool) changed, so the
   *     `hasFreshRow` no-op would serve stale picks. Force-regenerate IF the
   *     lineup already has a cache row (proxy for "has been viewed"); SKIP if
   *     not, so unviewed lineups warm lazily on first read (keeps volume down).
   *   - `read` — keep the `hasFreshRow` no-op so racing read enqueues coalesce.
   */
  private async shouldSkip(
    lineupId: number,
    hash: string,
    reason: PreGenReason,
  ): Promise<string | null> {
    if (reason === 'mutation') {
      const existing = await findLatestForLineup(this.db, lineupId);
      return existing ? null : 'skipped_unviewed';
    }
    return (await this.hasFreshRow(lineupId, hash)) ? 'noop_fresh' : null;
  }

  private async isFeatureDisabled(): Promise<boolean> {
    // ROK-2353: an inactive AI plugin skips queued jobs instead of throwing
    // (a throw would retry 3× and report each attempt as an error).
    if (!this.llmService.isPluginActive()) return true;
    const value = await this.settings.get(AI_SETTING_KEYS.SUGGESTIONS_ENABLED);
    return value === 'false';
  }

  /** Load a lineup only when it's in an active (`building`) phase. */
  private async loadActiveLineup(
    lineupId: number,
  ): Promise<VoterScopeLineup | null> {
    const [row] = await this.db
      .select({
        id: schema.communityLineups.id,
        visibility: schema.communityLineups.visibility,
        status: schema.communityLineups.status,
      })
      .from(schema.communityLineups)
      .where(eq(schema.communityLineups.id, lineupId))
      .limit(1);
    if (!row || row.status !== 'building') return null;
    return { id: row.id, visibility: row.visibility };
  }

  /** True when a non-expired row already exists for the current hash. */
  private async hasFreshRow(lineupId: number, hash: string): Promise<boolean> {
    const cached = await findLatestByHash(this.db, lineupId, hash);
    if (!cached) return false;
    const ttl =
      (cached.payload.suggestions ?? []).length > 0
        ? FRESH_TTL_MS
        : EMPTY_TTL_MS;
    return isFresh(cached.generatedAt, ttl);
  }
}
