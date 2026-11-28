/**
 * Fan-out batch with per-recipient failure isolation (ROK-2380 review M1).
 *
 * `createMany` is one prefs backfill + one multi-row INSERT, so a single bad
 * row (a user deleted between the recipient read and the insert) fails every
 * recipient. This wrapper keeps one INSERT per chunk on the happy path and,
 * when a chunk fails, retries that chunk recipient-by-recipient through
 * `create`, so only the bad rows are lost — the isolation the old
 * per-recipient loops had.
 *
 * Both callbacks run on `NotificationService`'s own pool connection, never a
 * caller's transaction, so a failed batch statement cannot poison the
 * per-recipient retries (postgres.js aborts a whole tx on one failure).
 * Each statement is atomic, so a failed *statement* stored nothing and the
 * retry cannot duplicate a row; `createMany` never throws after its INSERT
 * (a post-insert dispatch mismatch is logged, not thrown — review m-r2-1).
 * The fallback runs at most `FALLBACK_CONCURRENCY` creates at once, well
 * under the 10-connection pool.
 */
import * as Sentry from '@sentry/nestjs';
import type { Logger } from '@nestjs/common';
import type {
  CreateNotificationInput,
  NotificationDto,
} from './notification.types';

/** 500 rows × 7 bind params stays far under postgres.js's 65,534 cap. */
export const ISOLATED_BATCH_CHUNK_SIZE = 500;

/** Per-recipient fallback creates in flight at once (pool has 10). */
export const FALLBACK_CONCURRENCY = 4;

export interface IsolatedBatchDeps {
  logger: Pick<Logger, 'warn' | 'error'>;
  /** The notification service; called as methods so `this` stays bound. */
  svc: {
    createMany(inputs: CreateNotificationInput[]): Promise<NotificationDto[]>;
    create(input: CreateNotificationInput): Promise<NotificationDto | null>;
  };
}

interface ChunkResult {
  rows: NotificationDto[];
  failed: number;
  error: unknown;
}

const errText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

const toError = (err: unknown): Error =>
  err instanceof Error ? err : new Error(errText(err));

/** Map `items` through `fn` with at most `limit` calls in flight, in order. */
async function mapBounded<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let idx = next++; idx < items.length; idx = next++) {
      const item = items[idx];
      if (item !== undefined) out[idx] = await fn(item);
    }
  };
  const workers = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workers }, worker));
  return out;
}

/**
 * Create notifications in chunks of `chunkSize`; a failed chunk falls back to
 * one `create` per recipient. Resolves to every stored row (opted-out
 * recipients store none). Rejects only when EVERY recipient failed, matching
 * the "all failed => throw" the callers relied on.
 */
export async function createManyIsolatedNotifications(
  deps: IsolatedBatchDeps,
  inputs: CreateNotificationInput[],
  chunkSize: number = ISOLATED_BATCH_CHUNK_SIZE,
): Promise<NotificationDto[]> {
  const rows: NotificationDto[] = [];
  let failed = 0;
  let firstError: Error | undefined;
  for (let start = 0; start < inputs.length; start += chunkSize) {
    const chunk = inputs.slice(start, start + chunkSize);
    const result = await createChunk(deps, chunk);
    rows.push(...result.rows);
    failed += result.failed;
    if (result.failed > 0) firstError ??= toError(result.error);
  }
  if (inputs.length > 0 && failed === inputs.length) {
    throw firstError ?? new Error('createManyIsolated: every recipient failed');
  }
  return rows;
}

async function createChunk(
  deps: IsolatedBatchDeps,
  chunk: CreateNotificationInput[],
): Promise<ChunkResult> {
  try {
    return { rows: await deps.svc.createMany(chunk), failed: 0, error: null };
  } catch (err: unknown) {
    deps.logger.warn(
      `createMany batch of ${chunk.length} failed, retrying per recipient: ${errText(err)}`,
    );
    return createEach(deps, chunk, err);
  }
}

async function createEach(
  deps: IsolatedBatchDeps,
  chunk: CreateNotificationInput[],
  batchError: unknown,
): Promise<ChunkResult> {
  const settled = await mapBounded(
    chunk,
    FALLBACK_CONCURRENCY,
    async (input) => {
      try {
        return { ok: true as const, row: await deps.svc.create(input) };
      } catch (err: unknown) {
        return { ok: false as const, userId: input.userId, err };
      }
    },
  );
  const rows: NotificationDto[] = [];
  const failedUserIds: number[] = [];
  for (const r of settled) {
    if (!r.ok) failedUserIds.push(r.userId);
    else if (r.row) rows.push(r.row);
  }
  if (failedUserIds.length > 0)
    reportFailures(deps, chunk, failedUserIds, batchError);
  return { rows, failed: failedUserIds.length, error: batchError };
}

function reportFailures(
  deps: IsolatedBatchDeps,
  chunk: CreateNotificationInput[],
  failedUserIds: number[],
  batchError: unknown,
): void {
  const types = [...new Set(chunk.map((i) => i.type))].join(',');
  deps.logger.error(
    `Per-recipient retry: ${failedUserIds.length}/${chunk.length} notices failed (types=${types}, users=${failedUserIds.join(',')}): ${errText(batchError)}`,
  );
  Sentry.captureException(batchError, {
    tags: { context: 'notification-create-many-isolated', types },
    extra: { failedUserIds, chunkSize: chunk.length },
  });
}
