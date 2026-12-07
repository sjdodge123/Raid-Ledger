/**
 * ROK-2415 — one-time boot carry-over: legacy `stream-announcements` binding
 * rows become the Stream Announcements Channel setting, then are deleted.
 * The oldest qualifying row wins unless the setting is already set (never
 * overwritten); none qualifying, or qualifying rows from more than one guild,
 * leaves it unset (the admin picks the channel). The setting is written
 * BEFORE the delete, so a crash between them re-runs safely next boot; with
 * no rows left every later boot is a no-op. Runs whatever the plugin state
 * (cleanup of withdrawn data runs regardless). Never throws: a failure is
 * logged + sent to Sentry and the next boot retries.
 */
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { asc, eq } from 'drizzle-orm';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import { SettingsService } from '../../../settings/settings.service';
import {
  pickCarryOverChannel,
  type CarryOverRow,
} from './stream-announce-carryover.helpers';
import {
  getStreamAnnounceChannel,
  setStreamAnnounceChannel,
} from './stream-announce-channel.helpers';
import type { AnnounceDb } from './stream-announce.queries';

/** The retired binding purpose (no longer in `BindingPurposeEnum`). */
const LEGACY_STREAM_PURPOSE = 'stream-announcements';

@Injectable()
export class StreamAnnounceCarryOverService implements OnApplicationBootstrap {
  private readonly logger = new Logger(StreamAnnounceCarryOverService.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: AnnounceDb,
    private readonly settings: SettingsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.carryOver();
    } catch (err: unknown) {
      this.logger.error(
        `Stream announcements carry-over failed: ${String(err)}`,
      );
      Sentry.captureException(err);
    }
  }

  private async carryOver(): Promise<void> {
    const rows = await this.legacyRows();
    if (rows.length === 0) return;
    let channelId = await getStreamAnnounceChannel(this.settings);
    if (channelId === null) {
      channelId = pickCarryOverChannel(rows);
      if (channelId !== null) {
        await setStreamAnnounceChannel(this.settings, channelId);
      }
    }
    await this.db
      .delete(schema.channelBindings)
      .where(eq(schema.channelBindings.bindingPurpose, LEGACY_STREAM_PURPOSE));
    this.logger.log(
      `Moved stream announcements from ${rows.length} binding(s) to the ` +
        `Stream Announcements Channel setting (${channelId === null ? 'left unset' : `#${channelId}`})`,
    );
  }

  /** Legacy stream rows, oldest first. */
  private async legacyRows(): Promise<CarryOverRow[]> {
    const b = schema.channelBindings;
    return this.db
      .select({
        guildId: b.guildId,
        channelId: b.channelId,
        channelType: b.channelType,
        gameId: b.gameId,
        recurrenceGroupId: b.recurrenceGroupId,
        lifecycleState: b.lifecycleState,
      })
      .from(b)
      .where(eq(b.bindingPurpose, LEGACY_STREAM_PURPOSE))
      .orderBy(asc(b.createdAt));
  }
}
