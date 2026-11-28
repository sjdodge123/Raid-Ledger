/**
 * Batch helpers for NotificationService.createMany (ROK-1043).
 * Extracted from notification.service.ts to keep it within file size limits.
 */
import * as Sentry from '@sentry/nestjs';
import { Logger } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { DEFAULT_CHANNEL_PREFS } from '../drizzle/schema/notification-preferences';
import {
  mapNotificationToDto,
  mapPreferencesToDto,
} from './notification-mapping.helpers';
import type {
  CreateNotificationInput,
  NotificationDto,
  NotificationPreferencesDto,
} from './notification.types';
import type { DiscordNotificationService } from './discord-notification.service';
import {
  buildNotificationValues,
  resolveInputDelivery,
  type Delivery,
} from './notification-create.helpers';

/**
 * Load preferences for a list of users, backfilling defaults for users
 * without a row via a single ON CONFLICT DO NOTHING insert.
 */
export async function loadPreferencesForUsers(
  db: PostgresJsDatabase<typeof schema>,
  userIds: number[],
): Promise<Map<number, NotificationPreferencesDto>> {
  const rows = await db
    .select()
    .from(schema.userNotificationPreferences)
    .where(inArray(schema.userNotificationPreferences.userId, userIds));
  const byUser = new Map<number, NotificationPreferencesDto>();
  for (const row of rows) byUser.set(row.userId, mapPreferencesToDto(row));

  const missing = userIds.filter((id) => !byUser.has(id));
  if (missing.length > 0) {
    await db
      .insert(schema.userNotificationPreferences)
      .values(missing.map((userId) => ({ userId })))
      .onConflictDoNothing();
    for (const userId of missing) {
      byUser.set(userId, {
        userId,
        channelPrefs: { ...DEFAULT_CHANNEL_PREFS },
      });
    }
  }
  return byUser;
}

type NotificationRow = typeof schema.notifications.$inferSelect;

interface EligibleInput {
  input: CreateNotificationInput;
  delivery: Exclude<Delivery, 'none'>;
}

/** Keep inputs that reach the member somewhere (bell or DM), in input order. */
async function resolveEligible(
  db: PostgresJsDatabase<typeof schema>,
  inputs: CreateNotificationInput[],
): Promise<EligibleInput[]> {
  const userIds = [...new Set(inputs.map((i) => i.userId))];
  const prefsByUser = await loadPreferencesForUsers(db, userIds);
  const eligible: EligibleInput[] = [];
  for (const input of inputs) {
    const delivery = resolveInputDelivery(input, prefsByUser.get(input.userId));
    if (delivery !== 'none') eligible.push({ input, delivery });
  }
  return eligible;
}

async function insertNotificationBatch(
  db: PostgresJsDatabase<typeof schema>,
  logger: Logger,
  eligible: EligibleInput[],
): Promise<NotificationRow[]> {
  const now = new Date();
  const created = await db
    .insert(schema.notifications)
    .values(
      eligible.map(({ input, delivery }) =>
        buildNotificationValues(input, delivery, now),
      ),
    )
    .returning();
  const types = [...new Set(eligible.map((e) => e.input.type))].join(',');
  logger.log(`Created ${created.length} notifications (batch, types=${types})`);
  return created;
}

/**
 * Create many notifications in a single batch (ROK-1043).
 * Drops inputs with bell AND Discord off, and `skipDiscord` inputs without
 * `callerSendsDm` once the bell is off; bell-off + Discord-on inputs get a
 * hidden row (ROK-2290). Multi-row insert, then the Discord batch.
 */
export async function createManyNotifications(
  db: PostgresJsDatabase<typeof schema>,
  logger: Logger,
  discordService: DiscordNotificationService | null,
  inputs: CreateNotificationInput[],
): Promise<NotificationDto[]> {
  if (inputs.length === 0) return [];
  const eligible = await resolveEligible(db, inputs);
  if (eligible.length === 0) return [];
  const created = await insertNotificationBatch(db, logger, eligible);
  const sent = eligible.map((e) => e.input);
  dispatchDiscordBatch(logger, discordService, sent, created);
  return created.map(mapNotificationToDto);
}

/**
 * Pair each sent input with its created row. Index alignment is the contract
 * (Postgres keeps VALUES order in RETURNING). The rows are already committed,
 * so a length mismatch must NOT throw — a throw here would make
 * `createManyIsolated` re-create the whole chunk (duplicate rows + DMs). It is
 * reported loudly and falls back to pairing by user id where that is
 * unambiguous; anything else gets no DM.
 */
function pairInputsWithRows(
  logger: Logger,
  inputs: CreateNotificationInput[],
  created: NotificationRow[],
): { input: CreateNotificationInput; notification: NotificationRow }[] {
  if (created.length === inputs.length) {
    return inputs.flatMap((input, idx) => {
      const notification = created[idx];
      return notification ? [{ input, notification }] : [];
    });
  }
  const message = `dispatchDiscordBatch: inputs/created length mismatch (${inputs.length} vs ${created.length}) — insert-order invariant broken; dispatching by user id`;
  logger.error(message);
  Sentry.captureException(new Error(message), {
    tags: { context: 'notification-create-many-dispatch' },
  });
  return pairByUniqueUser(inputs, created);
}

function pairByUniqueUser(
  inputs: CreateNotificationInput[],
  created: NotificationRow[],
): { input: CreateNotificationInput; notification: NotificationRow }[] {
  const count = (ids: number[], id: number) =>
    ids.filter((x) => x === id).length;
  const inputIds = inputs.map((i) => i.userId);
  const rowIds = created.map((r) => r.userId);
  return inputs.flatMap((input) => {
    const notification = created.find((r) => r.userId === input.userId);
    const unique =
      count(inputIds, input.userId) === 1 && count(rowIds, input.userId) === 1;
    return notification && unique ? [{ input, notification }] : [];
  });
}

function dispatchDiscordBatch(
  logger: Logger,
  discordService: DiscordNotificationService | null,
  inputs: CreateNotificationInput[],
  created: NotificationRow[],
): void {
  if (!discordService) return;
  const jobs = pairInputsWithRows(logger, inputs, created)
    .filter(({ input }) => !input.skipDiscord)
    .map(({ input, notification }) => ({
      notificationId: notification.id,
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
    }));
  if (jobs.length === 0) return;
  discordService.dispatchMany(jobs).catch((err: unknown) => {
    logger.warn(
      `Failed to dispatch Discord batch: ${err instanceof Error ? err.message : 'Unknown error'}`,
    );
  });
}
