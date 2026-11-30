import {
  pgTable,
  serial,
  integer,
  timestamp,
  text,
  unique,
  uuid,
  varchar,
  check,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users';
import { events } from './events';
import { characters } from './characters';
import { seriesSignups } from './series-signups';

/**
 * Confirmation status for event signups.
 * - pending: User signed up but hasn't confirmed character
 * - confirmed: User confirmed which character they're bringing
 * - changed: User changed their character selection after initial confirmation
 */
export type ConfirmationStatus = 'pending' | 'confirmed' | 'changed';

/**
 * Signup status for tracking attendance intent.
 * - signed_up: User is attending
 * - tentative: User might attend
 * - declined: User gracefully declined (≥23h before event start)
 * - roached_out: User cancelled late (<23h before event start)
 * - departed: User left voice mid-event and grace period expired (ROK-596)
 */
export type SignupStatus =
  'signed_up' | 'tentative' | 'declined' | 'roached_out' | 'departed';

/**
 * Event signups table for tracking user participation in events.
 * Implements FR-006 Native Sign-Up functionality, ROK-131 Character Confirmation,
 * and ROK-137 Anonymous Discord Participants.
 *
 * Supports both RL members (user_id set) and anonymous Discord participants
 * (discord_user_id set, user_id null). CHECK constraint ensures at least one identifier.
 */
export const eventSignups = pgTable(
  'event_signups',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .references(() => events.id, { onDelete: 'cascade' })
      .notNull(),
    /** Nullable for anonymous Discord participants (ROK-137) */
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    /** Discord user ID for anonymous participants (ROK-137) */
    discordUserId: varchar('discord_user_id', { length: 255 }),
    /** Discord username for anonymous participants (ROK-137) */
    discordUsername: varchar('discord_username', { length: 255 }),
    /** Discord avatar hash for anonymous participants (ROK-137) */
    discordAvatarHash: varchar('discord_avatar_hash', { length: 255 }),
    /** Optional signup note/message */
    note: text('note'),
    /**
     * Character the user is bringing to the event (ROK-131 AC-1).
     * Nullable - not all events require character confirmation.
     */
    characterId: uuid('character_id').references(() => characters.id, {
      onDelete: 'set null',
    }),
    /**
     * Character confirmation status (ROK-131 AC-1).
     * - 'pending': signed up but character not confirmed
     * - 'confirmed': character confirmed for the event
     * - 'changed': user changed selection after initial confirmation
     */
    confirmationStatus: varchar('confirmation_status', { length: 20 })
      .default('pending')
      .notNull(),
    /**
     * Signup status for attendance intent (ROK-137).
     * - 'signed_up': attending
     * - 'tentative': might attend
     * - 'declined': won't attend
     */
    status: varchar('status', { length: 20 }).default('signed_up').notNull(),
    /**
     * Preferred roles for multi-role signup (ROK-452).
     * Stores an array of roles the player is willing to play (e.g., ['tank', 'dps']).
     * Used by auto-allocation to optimally assign players to roster slots.
     * Null or empty means no role preference expressed.
     */
    preferredRoles: text('preferred_roles').array(),
    /** Post-event attendance status recorded by organizer (ROK-421) */
    attendanceStatus: varchar('attendance_status', { length: 20 }),
    /**
     * Who set `attendance_status` (ROK-1940): `'voice'` = the voice-session
     * auto-populate, `'manual'` = an organiser via recordAttendance. Null on
     * rows with no status (and on legacy rows until the backfill runs).
     */
    attendanceSource: varchar('attendance_source', { length: 10 }),
    /** Timestamp when attendance was last recorded (ROK-421) */
    attendanceRecordedAt: timestamp('attendance_recorded_at'),
    /** Timestamp when signup was cancelled/roached out (ROK-421 AC#8/#9) */
    roachedOutAt: timestamp('roached_out_at'),
    /**
     * Timestamp the attendee marked themselves "running late" (ROK-1379).
     * Null = not running late. Distinct from `status` — late is not a change
     * of attendance intent. Auto-cleared on voice-join / "I'm here now".
     */
    runningLateAt: timestamp('running_late_at'),
    /**
     * Optional ETA-late minutes (ROK-1379). Column exists now for the
     * fast-follow ETA presets; v1 does not populate it.
     */
    lateMinutes: integer('late_minutes'),
    signedUpAt: timestamp('signed_up_at').defaultNow().notNull(),
    /**
     * When this signup last became active (ROK-2293): set on insert and on
     * every inactive → active flip (declined / roached_out / departed back to
     * signed_up / tentative). `signed_up_at` keeps the original signup time
     * because roster/bench order sorts by it. The reminder cron skips a window
     * for a signup activated within REMINDER_FRESH_SIGNUP_GRACE_MS.
     */
    // UTC wall clock regardless of the DB session zone (compared as an
    // instant against Date.now() by the reminder skip rule).
    activatedAt: timestamp('activated_at')
      .default(sql`(now() at time zone 'utc')`)
      .notNull(),
    /**
     * Series membership that created/attached this signup (ROK-1728).
     * Null = a single-night signup. Cleared on future rows when the
     * membership ends; past rows keep it as history.
     */
    seriesSignupId: integer('series_signup_id').references(
      () => seriesSignups.id,
      { onDelete: 'set null' },
    ),
  },
  (table) => [
    // Ensure each RL user can only sign up once per event (AC-4)
    unique('unique_event_user').on(table.eventId, table.userId),
    // Ensure each anonymous Discord user can only sign up once per event
    unique('unique_event_discord_user').on(table.eventId, table.discordUserId),
    // Either user_id or discord_user_id must be set
    check(
      'user_or_discord',
      sql`${table.userId} IS NOT NULL OR ${table.discordUserId} IS NOT NULL`,
    ),
    // Performance indexes for common query patterns. ROK-2385: no lone
    // event_id index — unique_event_user and idx_event_signups_event_id_status
    // both lead with event_id and cover it (incl. the FK RI scan).
    index('idx_event_signups_discord_user_id').on(table.discordUserId),
    index('idx_event_signups_user_id').on(table.userId),
    // ROK-704: Composite index for roster queries that filter by event + status
    index('idx_event_signups_event_id_status').on(table.eventId, table.status),
    // ROK-1157: FK backing index (parent delete / RI scan)
    index('idx_event_signups_character_id').on(table.characterId),
    // ROK-1728: FK backing index
    index('idx_event_signups_series_signup_id').on(table.seriesSignupId),
  ],
);
