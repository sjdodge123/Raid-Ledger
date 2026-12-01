import {
  pgTable,
  uuid,
  integer,
  text,
  timestamp,
  jsonb,
  boolean,
  index,
} from 'drizzle-orm/pg-core';
import { users } from './users';

/**
 * Notifications table (ROK-197)
 * Stores in-app notifications for users
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    /** Notification type for categorization and filtering */
    type: text('type', {
      enum: [
        'slot_vacated',
        'event_reminder',
        'new_event',
        'subscribed_game',
        'achievement_unlocked',
        'level_up',
        'missed_event_nudge',
        'event_rescheduled',
        'event_delayed',
        'running_late',
        'bench_promoted',
        'event_cancelled',
        'roster_reassigned',
        'tentative_displaced',
        'member_returned',
        'recruitment_reminder',
        'role_gap_alert',
        'lineup_steam_nudge',
        'community_lineup',
        'lineup_lfg_offer',
        'scheduling_poll',
        'voice_access_lost',
        'user_deactivated_discord',
        'user_reactivated_discord',
        'post_event_followup',
        'lfg_invite',
        'lfg_player_invite',
        'hub_leader_post',
        'hub_event_tagged',
        'hub_proposal_submitted',
        'hub_proposal_reviewed',
        'valheim_claim_suggestion',
        'gg_ready',
        'calendar_needs_reconnect',
        'event_roster_ping',
        'system',
      ],
    }).notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    /** Additional data (event_id, link, etc.) */
    payload: jsonb('payload'),
    /** Timestamp when notification was read (null = unread) */
    readAt: timestamp('read_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    /** Notifications expire after a certain period */
    expiresAt: timestamp('expires_at'),
    /**
     * ROK-2290: the member muted this type's bell but kept its Discord DM.
     * The row exists for the DM (and its read/dedupe bookkeeping) but bell
     * reads must not list or count it.
     */
    inAppHidden: boolean('in_app_hidden').default(false).notNull(),
  },
  (table) => ({
    // Composite index for efficient unread queries (userId + readAt IS NULL)
    userUnreadIdx: index('notifications_user_unread_idx').on(
      table.userId,
      table.readAt,
    ),
    // Performance index for cleanup queries
    expiresAtIdx: index('idx_notifications_expires_at').on(table.expiresAt),
  }),
);

// Type inference helpers
export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;
