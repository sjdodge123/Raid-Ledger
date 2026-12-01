/**
 * Discord notification embed helpers.
 * Extracted from discord-notification-embed.service.ts for file size compliance (ROK-711).
 */
import { absoluteEmbedImageUrl } from '../discord-bot/services/embed-thumbnail.helpers';
import { EmbedBuilder } from 'discord.js';
import type {
  DmEmbed,
  EmbedState,
} from '../discord-bot/embeds/embed-chrome.helpers';
import type { NotificationType } from '../drizzle/schema/notification-preferences';
import {
  applyHubEventTaggedEmbed,
  applySubscribedGameEmbed,
} from './notification-embed.subscribed-game';
import { applyLfgInviteEmbed } from './lfg-affinity-dm.helpers';
import { applyLfgPlayerInviteEmbed } from './notification-embed.lfg-player-invite';
import { addPollHubField } from './notification-embed.poll-hub';
import { dmVoiceFieldValue } from './notification-voice.helpers';
import {
  DISCORD_LIMITS,
  fitDiscordText,
  neutraliseMaskedLinks,
} from './notification-embed.discord-text';

/** Safely convert an unknown payload value to a string. */
export function toStr(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean')
    return `${value}`;
  return '';
}

/**
 * Notification type to lifecycle STATE (ROK-1477 §4, replaces
 * the deleted type→colour map). Colour is never chosen here — the state is
 * handed to `createDmEmbed`, and `colorForState` is the only map from a state
 * to a palette entry.
 *
 * The `Record` is EXHAUSTIVE on purpose: a new `NotificationType` becomes a
 * `tsc --noEmit` error instead of silently inheriting slate. Do not add a
 * `Partial<>` or a `??` fallback.
 */
export const NOTIFICATION_EMBED_STATES: Record<NotificationType, EmbedState> = {
  slot_vacated: 'announcing',
  event_reminder: 'needs_you',
  new_event: 'announcing',
  subscribed_game: 'announcing',
  // No lifecycle: a settled fact that asks nothing of the reader (A3).
  achievement_unlocked: 'done',
  level_up: 'done',
  missed_event_nudge: 'needs_you',
  event_rescheduled: 'needs_you',
  event_delayed: 'needs_you',
  running_late: 'needs_you',
  bench_promoted: 'live',
  event_cancelled: 'cancelled',
  roster_reassigned: 'done',
  tentative_displaced: 'done',
  member_returned: 'done',
  recruitment_reminder: 'announcing',
  role_gap_alert: 'needs_you',
  lineup_steam_nudge: 'announcing',
  community_lineup: 'announcing',
  // ROK-2311: split types keep their parent row's register.
  lineup_lfg_offer: 'announcing',
  scheduling_poll: 'announcing',
  voice_access_lost: 'announcing',
  // ROK-1471: the LFG invite DM announces a group that just formed.
  lfg_invite: 'announcing',
  // ROK-1455: a player-sent invite to a group — same announcing register.
  lfg_player_invite: 'announcing',
  // ROK-1832: a leader post is news; a group-tagged event announces.
  hub_leader_post: 'done',
  hub_event_tagged: 'announcing',
  // ROK-1870: a proposal waiting on staff; its review outcome.
  hub_proposal_submitted: 'needs_you',
  hub_proposal_reviewed: 'done',
  // ROK-1933: asks the player to confirm a character is theirs.
  valheim_claim_suggestion: 'needs_you',
  // ROK-2187: "your GG <year> is ready" announces, asks nothing.
  gg_ready: 'announcing',
  calendar_needs_reconnect: 'needs_you',
  // ROK-2390: someone called the roster's attention to the discussion.
  event_roster_ping: 'needs_you',
  user_deactivated_discord: 'done',
  user_reactivated_discord: 'done',
  post_event_followup: 'done',
  system: 'done',
};

/**
 * Resolve the embed state a notification type renders in.
 *
 * @param type - The notification type being rendered.
 * @returns The lifecycle state `createDmEmbed` should be given.
 */
export function notificationEmbedState(type: NotificationType): EmbedState {
  return NOTIFICATION_EMBED_STATES[type];
}

/**
 * Author lines for the standalone notification-DM builders, in the
 * `COMMAND_REPLY_AUTHORS` idiom (ROK-1462): glyph + SCREAMING STATE, no
 * markdown and no `<t:…>` — Discord renders neither in an author line.
 *
 * Proposed under ROK-1477 A9; the operator approves the copy at PR review.
 */
export const NOTIFICATION_EMBED_AUTHORS = {
  /** `post-event-reminder` "Thanks for joining!" — the event is over. */
  POST_EVENT_THANKS: '■ EVENT ENDED',
  /** `post-event-followup-prompt` "Schedule a follow-up?". */
  POST_EVENT_FOLLOWUP: '📅 FOLLOW-UP?',
  /** `recruitment-reminder` bump card — spots are still open. */
  RECRUITMENT_BUMP: '📢 SPOTS AVAILABLE',
  /** `departure-grace` slot-vacated card — asks the organiser to promote. */
  SLOT_VACATED: '◌ FILL NEEDED',
  /** `listeners/pug-invite` accept card — the reader is on the roster. */
  PUG_INVITE_ACCEPTED: '▸ SPOT CONFIRMED',
  /** `listeners/pug-invite` decline card. */
  PUG_INVITE_DECLINED: '✕ INVITE DECLINED',
  /** `departure-promote` fallback card when the original embed is missing. */
  DEPARTURE_PROMOTED: '■ ROSTER UPDATED',
} as const;

/** Emoji per notification type. */
const TYPE_EMOJI: Record<string, string> = {
  event_reminder: '⏰',
  new_event: '📅',
  subscribed_game: '🎮',
  slot_vacated: '🚪',
  member_returned: '🔙',
  bench_promoted: '🎉',
  roster_reassigned: '🔄',
  tentative_displaced: '⏳',
  event_rescheduled: '📆',
  event_delayed: '⏰',
  running_late: '🏃',
  event_cancelled: '❌',
  achievement_unlocked: '🏆',
  level_up: '⬆️',
  missed_event_nudge: '👋',
  recruitment_reminder: '📢',
  lineup_steam_nudge: '🔗',
  community_lineup: '🎯',
  lineup_lfg_offer: '🎯',
  scheduling_poll: '🎯',
  voice_access_lost: '🚪',
  lfg_invite: '👥',
  lfg_player_invite: '✉️',
  hub_leader_post: '📣',
  hub_event_tagged: '🛡️',
  hub_proposal_submitted: '🗳️',
  hub_proposal_reviewed: '🏕️',
  valheim_claim_suggestion: '🛡️',
  gg_ready: '🎮',
  calendar_needs_reconnect: '📅',
  event_roster_ping: '📣',
  role_gap_alert: '\u26A0\uFE0F',
};

/** Get emoji for notification type. */
export function getEmojiForType(type: NotificationType): string {
  return TYPE_EMOJI[type] ?? '🔔';
}

/** Human-readable label per notification type. */
const TYPE_LABEL: Record<string, string> = {
  event_reminder: 'Event Reminder',
  new_event: 'New Event',
  subscribed_game: 'Game Activity',
  slot_vacated: 'Slot Vacated',
  member_returned: 'Member Returned',
  bench_promoted: 'Bench Promoted',
  roster_reassigned: 'Roster Reassigned',
  tentative_displaced: 'Tentative Displaced',
  event_rescheduled: 'Event Rescheduled',
  event_delayed: 'Event Delayed',
  running_late: 'Running Late',
  event_cancelled: 'Event Cancelled',
  achievement_unlocked: 'Achievement',
  level_up: 'Level Up',
  missed_event_nudge: 'Missed Event',
  recruitment_reminder: 'Recruitment Reminder',
  lineup_steam_nudge: 'Steam Link Nudge',
  community_lineup: 'Community Lineup',
  lineup_lfg_offer: 'LFG Offer',
  scheduling_poll: 'Scheduling Poll',
  voice_access_lost: 'Voice Access Removed',
  lfg_invite: 'LFG Group Forming',
  lfg_player_invite: 'LFG Invite',
  hub_leader_post: 'Group Post',
  hub_event_tagged: 'Group Event',
  hub_proposal_submitted: 'Hub Proposal',
  hub_proposal_reviewed: 'Hub Proposal Reviewed',
  valheim_claim_suggestion: 'Raid Ledger · Valheim',
  gg_ready: 'GG',
  calendar_needs_reconnect: 'Calendar',
  event_roster_ping: 'Event',
  role_gap_alert: 'Role Gap Alert',
};

/** Get human-readable label for notification type. */
export function getTypeLabel(type: NotificationType): string {
  return TYPE_LABEL[type] ?? 'Notification';
}

/**
 * Add a field to an embed if the payload value is truthy. Every payload-driven
 * field value goes through here, and they carry user text (event titles, slot
 * and game names), so a `[label](url)` is neutralised like the description.
 */
function addFieldIf(
  embed: EmbedBuilder,
  payload: Record<string, unknown>,
  key: string,
  name: string,
  inline = true,
): void {
  if (!payload[key]) return;
  const value = fitDiscordText(
    neutraliseMaskedLinks(toStr(payload[key])),
    DISCORD_LIMITS.fieldValue,
  );
  embed.addFields({ name, value, inline });
}

/** Add a voice channel field: the live link, or a planned temporary channel. */
function addVoiceChannelField(
  embed: EmbedBuilder,
  payload: Record<string, unknown>,
): void {
  const value = dmVoiceFieldValue(payload);
  if (value) embed.addFields({ name: 'Voice Channel', value, inline: true });
}

/** [payloadKey, fieldName] pairs + whether the voice channel field shows. */
type TypeFieldDef = { fields: [string, string][]; voice: boolean };

const LINEUP_FIELDS: TypeFieldDef = {
  fields: [['gameName', 'Game']],
  voice: false,
};

/** Field definitions per notification type: [payloadKey, fieldName] pairs + voice flag. */
const TYPE_FIELD_DEFS: Partial<Record<NotificationType, TypeFieldDef>> = {
  event_reminder: { fields: [['eventTitle', 'Event']], voice: true },
  new_event: { fields: [['gameName', 'Game']], voice: true },
  slot_vacated: { fields: [['slotName', 'Slot']], voice: true },
  voice_access_lost: { fields: [['slotName', 'Slot']], voice: true },
  member_returned: { fields: [['slotName', 'Slot']], voice: true },
  event_cancelled: { fields: [['eventTitle', 'Event']], voice: false },
  event_rescheduled: { fields: [], voice: true },
  event_delayed: { fields: [], voice: true },
  running_late: { fields: [], voice: true },
  bench_promoted: { fields: [], voice: true },
  tentative_displaced: { fields: [], voice: true },
  missed_event_nudge: { fields: [['eventTitle', 'Event']], voice: false },
  role_gap_alert: {
    fields: [
      ['eventTitle', 'Event'],
      ['gapSummary', 'Missing Roles'],
      ['rosterSummary', 'Roster'],
    ],
    voice: false,
  },
  recruitment_reminder: {
    fields: [
      ['eventTitle', 'Event'],
      ['signupSummary', 'Signups'],
      ['gameName', 'Game'],
    ],
    voice: true,
  },
  community_lineup: LINEUP_FIELDS,
  // ROK-2311: split out of community_lineup; old rows keep the entry above.
  scheduling_poll: LINEUP_FIELDS,
  lineup_lfg_offer: LINEUP_FIELDS,
};

/** Types whose DM replaces the description with a structured layout. */
const STRUCTURED_EMBEDS: Partial<
  Record<NotificationType, (e: DmEmbed, p: Record<string, unknown>) => void>
> = {
  subscribed_game: applySubscribedGameEmbed,
  hub_event_tagged: applyHubEventTaggedEmbed,
  lfg_invite: applyLfgInviteEmbed,
  lfg_player_invite: applyLfgPlayerInviteEmbed,
};

/**
 * Add type-specific fields to a notification embed.
 *
 * Takes a `DmEmbed` (ROK-1455): every notification embed is a DM, and the
 * player-invite branch appends personalized fields, which only a `DmEmbed`
 * may carry — the brand is what keeps that a compile-time fact.
 */
export function addTypeSpecificFields(
  embed: DmEmbed,
  type: NotificationType,
  payload?: Record<string, unknown>,
): void {
  if (!payload) return;
  const structured = STRUCTURED_EMBEDS[type];
  if (structured) {
    structured(embed, payload);
    return;
  }
  const thumbnail =
    typeof payload.gameCoverUrl === 'string'
      ? absoluteEmbedImageUrl(payload.gameCoverUrl)
      : null;
  if (thumbnail) {
    embed.setThumbnail(thumbnail);
  }
  if (type === 'roster_reassigned') {
    addRosterReassignedFields(embed, payload);
    return;
  }
  const def = TYPE_FIELD_DEFS[type];
  if (!def) return;
  for (const [key, name] of def.fields) addFieldIf(embed, payload, key, name);
  if (def.voice) addVoiceChannelField(embed, payload);
  if (type === 'community_lineup' || type === 'scheduling_poll')
    addPollHubField(embed, payload);
}

/** Handle roster_reassigned with conditional newRole field. */
function addRosterReassignedFields(
  embed: EmbedBuilder,
  payload: Record<string, unknown>,
): void {
  addFieldIf(embed, payload, 'oldRole', 'Previous Role');
  if (payload.newRole && payload.newRole !== 'player')
    addFieldIf(embed, payload, 'newRole', 'New Role');
  addVoiceChannelField(embed, payload);
}

export {
  buildExtraRows,
  buildPrimaryButton,
  buildInlineButtons,
} from './notification-embed.buttons';
