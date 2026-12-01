import { pgTable, integer, jsonb } from 'drizzle-orm/pg-core';
import { users } from './users';

/**
 * All supported notification types.
 *
 * `new_event` is the EVENT INVITES type (member + character invites; ROK-2311
 * Q1 relabel). A future "new event announced" notice must get its own type
 * rather than reuse `new_event`.
 */
export const NOTIFICATION_TYPES = [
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
  /** ROK-2390: @event in an event discussion pings the roster. */
  'event_roster_ping',
  'system',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * Delivery channels for notifications.
 */
export const CHANNELS = ['inApp', 'push', 'discord'] as const;
export type Channel = (typeof CHANNELS)[number];

export type ChannelPrefs = Record<NotificationType, Record<Channel, boolean>>;

/**
 * Default channel preferences matrix.
 * Existing types: all channels on.
 * Future/new types (achievement, level-up, nudge): in-app only.
 */
export const DEFAULT_CHANNEL_PREFS: ChannelPrefs = {
  slot_vacated: { inApp: true, push: true, discord: true },
  event_reminder: { inApp: true, push: true, discord: true },
  new_event: { inApp: true, push: true, discord: true },
  subscribed_game: { inApp: true, push: true, discord: true },
  achievement_unlocked: { inApp: true, push: false, discord: false },
  level_up: { inApp: true, push: false, discord: false },
  missed_event_nudge: { inApp: true, push: true, discord: true },
  event_rescheduled: { inApp: true, push: true, discord: true },
  event_delayed: { inApp: true, push: true, discord: true },
  running_late: { inApp: true, push: true, discord: true },
  bench_promoted: { inApp: true, push: true, discord: true },
  event_cancelled: { inApp: true, push: true, discord: true },
  roster_reassigned: { inApp: true, push: true, discord: true },
  tentative_displaced: { inApp: true, push: true, discord: true },
  member_returned: { inApp: true, push: true, discord: true },
  recruitment_reminder: { inApp: true, push: true, discord: true },
  role_gap_alert: { inApp: true, push: true, discord: true },
  lineup_steam_nudge: { inApp: true, push: false, discord: true },
  community_lineup: { inApp: true, push: true, discord: true },
  // ROK-2311 Q4/Q5/Q7: split out of Community Lineup / Slot Vacated.
  lineup_lfg_offer: { inApp: true, push: false, discord: false },
  scheduling_poll: { inApp: true, push: true, discord: true },
  voice_access_lost: { inApp: true, push: true, discord: true },
  user_deactivated_discord: { inApp: true, push: false, discord: false },
  user_reactivated_discord: { inApp: true, push: false, discord: false },
  post_event_followup: { inApp: true, push: false, discord: true },
  lfg_invite: { inApp: true, push: false, discord: true },
  /** ROK-1455 D2 — opt-OUT: a player-sent invite; the restraints are the consent. */
  lfg_player_invite: { inApp: true, push: false, discord: true },
  // ROK-1832 D1: group notices follow the lfg_invite precedent.
  hub_leader_post: { inApp: true, push: false, discord: true },
  hub_event_tagged: { inApp: true, push: false, discord: true },
  // ROK-1870: proposal submitted (staff only) / reviewed (the proposer).
  hub_proposal_submitted: { inApp: true, push: false, discord: true },
  hub_proposal_reviewed: { inApp: true, push: false, discord: true },
  // ROK-1933 Q7 (recommended, not yet ruled): a Discord DM only.
  valheim_claim_suggestion: { inApp: false, push: false, discord: true },
  gg_ready: { inApp: true, push: false, discord: true },
  // ROK-1866 D4: one nudge per reconnect episode, in-app + DM, default on.
  calendar_needs_reconnect: { inApp: true, push: false, discord: true },
  // ROK-2390: bell only — the Discord ping is the thread @mention, not a DM.
  event_roster_ping: { inApp: true, push: false, discord: false },
  system: { inApp: true, push: false, discord: false },
};

/**
 * User notification preferences table (ROK-197, ROK-179)
 * Stores per-type-per-channel preference matrix as JSONB.
 */
export const userNotificationPreferences = pgTable(
  'user_notification_preferences',
  {
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .primaryKey(),
    channelPrefs: jsonb('channel_prefs')
      .$type<ChannelPrefs>()
      .default(DEFAULT_CHANNEL_PREFS)
      .notNull(),
  },
);

// Type inference helpers
export type UserNotificationPreferences =
  typeof userNotificationPreferences.$inferSelect;
export type NewUserNotificationPreferences =
  typeof userNotificationPreferences.$inferInsert;
