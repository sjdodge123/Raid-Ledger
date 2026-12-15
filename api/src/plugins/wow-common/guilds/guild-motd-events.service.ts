/**
 * ROK-2458 §2 — recomposes a guild's Message of the Day from this week's
 * events. One write path, one lock (D2): `lockIngameText` + `writeIngameText`
 * with `ingame_motd_updated_by = NULL` and `ingame_motd_composed = true`; an
 * unchanged result writes nothing (D3).
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  MOTD_EVENTS_DEFAULT_OPENER,
  isValidIanaTimezone,
} from '@raid-ledger/contract';
import { and, eq } from 'drizzle-orm';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import { SettingsService } from '../../../settings/settings.service';
import {
  lockIngameText,
  writeIngameText,
  type Db,
  type Tx,
} from './guild-ingame-text.queries';
import {
  composeGuildMotd,
  motdHost,
  type MotdEventInput,
} from './guild-motd-compose.helpers';
import {
  countOccupiedRoles,
  findMotdEvents,
  findMotdSettings,
  type MotdReader,
} from './guild-motd-events.queries';
import { openRolesFor } from './guild-motd-open-roles.helpers';

/** A `wow_guild`'s MOTD-follows-events settings, defaults applied. */
export interface MotdEventsSettings {
  enabled: boolean;
  /** Stored opener, else `MOTD_EVENTS_DEFAULT_OPENER`. */
  opener: string;
  /** Stored guild timezone (null = community default). */
  timezone: string | null;
  /** Guild timezone, else the instance default, else `UTC`. */
  effectiveTimezone: string;
  /** The community default: the instance default timezone, else `UTC`. */
  defaultTimezone: string;
}

const validTz = (tz: string | null | undefined): tz is string =>
  typeof tz === 'string' && tz !== '' && isValidIanaTimezone(tz);

@Injectable()
export class GuildMotdEventsService {
  private readonly logger = new Logger(GuildMotdEventsService.name);
  /** Each cause of a dropped "Sign up" is warned once (no address / too long). */
  private readonly warnedHost = new Set<'unconfigured' | 'tooLong'>();

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly settings: SettingsService,
  ) {}

  /** Settings for a `wow_guild`; null for a missing guild or another hub kind. */
  async loadSettings(
    db: MotdReader,
    guildId: number,
  ): Promise<MotdEventsSettings | null> {
    const row = await findMotdSettings(db, guildId);
    if (!row || row.kind !== 'wow_guild') return null;
    const fallback = await this.settings.getDefaultTimezone();
    const defaultTimezone = validTz(fallback) ? fallback : 'UTC';
    return {
      enabled: row.followsEvents,
      opener: row.opener ?? MOTD_EVENTS_DEFAULT_OPENER,
      timezone: row.timezone,
      effectiveTimezone: validTz(row.timezone) ? row.timezone : defaultTimezone,
      defaultTimezone,
    };
  }

  /** What the composer would write now (switch on or off); null for a non-`wow_guild`. No write. */
  async preview(
    guildId: number,
    now: Date = new Date(),
  ): Promise<string | null> {
    const settings = await this.loadSettings(this.db, guildId);
    if (!settings) return null;
    return this.previewWith(guildId, settings, now);
  }

  /** `preview` with settings the caller already loaded (one settings load per editor GET). */
  previewWith(
    guildId: number,
    settings: MotdEventsSettings,
    now: Date = new Date(),
  ): Promise<string> {
    return this.compose(this.db, guildId, settings, now);
  }

  /** §2 — recompose and write when the text changed; true when written. */
  async recompose(guildId: number, now: Date = new Date()): Promise<boolean> {
    return this.db.transaction((tx) => this.recomposeIn(tx, guildId, now));
  }

  /**
   * `recompose` inside the caller's transaction (D8: the hub text save). The
   * advisory lock is re-entrant in the same transaction, so a caller already
   * holding `lockIngameText` keeps one lock and sees its own writes.
   */
  async recomposeIn(
    tx: Tx,
    guildId: number,
    now: Date = new Date(),
  ): Promise<boolean> {
    const stored = await lockIngameText(tx, guildId);
    const settings = await this.loadSettings(tx, guildId);
    if (!settings?.enabled) return false;
    const text = await this.compose(tx, guildId, settings, now);
    if (text === stored.motd.text) {
      await this.markComposed(tx, guildId);
      return false;
    }
    await writeIngameText(tx, guildId, {
      ingameMotd: text,
      ingameMotdUpdatedAt: now,
      ingameMotdUpdatedBy: null,
      ingameMotdComposed: true,
    });
    return true;
  }

  /**
   * The switch was turned on over a text that already equals the composed
   * one: flag it composed (and nothing else — no timestamp, no author).
   */
  private async markComposed(tx: Tx, guildId: number): Promise<void> {
    await tx
      .update(schema.guildProfiles)
      .set({ ingameMotdComposed: true })
      .where(
        and(
          eq(schema.guildProfiles.guildId, guildId),
          eq(schema.guildProfiles.ingameMotdComposed, false),
        ),
      );
  }

  private async compose(
    db: MotdReader,
    guildId: number,
    settings: MotdEventsSettings,
    now: Date,
  ): Promise<string> {
    const events = await this.openEvents(db, guildId, now);
    return composeGuildMotd({
      opener: settings.opener,
      timeZone: settings.effectiveTimezone,
      host: await this.host(),
      events,
    });
  }

  /** Qualifying events that still have room, soonest first. */
  private async openEvents(
    db: MotdReader,
    guildId: number,
    now: Date,
  ): Promise<MotdEventInput[]> {
    const rows = await findMotdEvents(db, guildId, now);
    const counts = await countOccupiedRoles(
      db,
      rows.map((r) => r.id),
    );
    return rows.flatMap((r) => {
      const roles = openRolesFor(r, counts.get(r.id) ?? new Map());
      return roles === null
        ? []
        : [{ start: r.duration[0], title: r.title, roles }];
    });
  }

  /**
   * The deployer-configured site address (never the localhost fallback); none
   * configured or a too-long one drops "Sign up" (warned once, never per compose).
   */
  private async host(): Promise<string | null> {
    const url = await this.settings.getTrustedClientUrl();
    const host = motdHost(url);
    if (host === null) this.warnHostOnce(url === null);
    return host;
  }

  private warnHostOnce(unconfigured: boolean): void {
    const cause = unconfigured ? 'unconfigured' : 'tooLong';
    if (this.warnedHost.has(cause)) return;
    this.warnedHost.add(cause);
    this.logger.warn(
      unconfigured
        ? 'MOTD events: no public site address configured; omitting "Sign up"'
        : 'MOTD events: site address too long; omitting "Sign up"',
    );
  }
}
