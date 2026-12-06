import { z } from 'zod';

export const BindingPurposeEnum = z.enum([
  'game-announcements',
  'game-voice-monitor',
  'general-lobby',
  // ROK-1471: manual override binding a pre-existing forum as the LFG board.
  'lfg-board',
  // ROK-1766: a text channel that receives every Quick Play session of one game.
  'quick-play-announcements',
  // ROK-2412: a text channel that announces opted-in players going live on Twitch.
  'stream-announcements',
]);

export const ChannelTypeEnum = z.enum(['text', 'voice', 'forum']);

export const ChannelBindingConfigSchema = z.object({
  minPlayers: z.number().int().min(1).optional(),
  autoClose: z.boolean().optional(),
  gracePeriod: z.number().int().min(0).optional(),
  notificationChannelId: z.string().optional(),
  allowJustChatting: z.boolean().optional(),
});

/** ROK-1428: lifecycle state of an auto-managed game channel (absent ⇒ `active`). */
export const BindingLifecycleStateEnum = z.enum(['active', 'archived']);
export type BindingLifecycleState = z.infer<typeof BindingLifecycleStateEnum>;

export const ChannelBindingSchema = z.object({
  id: z.string().uuid(),
  guildId: z.string(),
  channelId: z.string(),
  channelName: z.string().optional(),
  channelType: ChannelTypeEnum,
  bindingPurpose: BindingPurposeEnum,
  gameId: z.number().int().nullable(),
  gameName: z.string().nullable().optional(),
  /** Series (recurrence group) this binding scopes to; null for game/global bindings (ROK-1351). */
  recurrenceGroupId: z.string().uuid().nullable().optional(),
  config: ChannelBindingConfigSchema.nullable(),
  /**
   * ROK-1428 channel lifecycle. All optional so older fixtures and clients
   * parse: absent ⇒ `active`, manual (`autoManaged: false`), unpinned.
   */
  lifecycleState: BindingLifecycleStateEnum.optional(),
  /** True when Raid Ledger created this channel and may archive/unarchive it. */
  autoManaged: z.boolean().optional(),
  /** An admin pin: the reconciler never archives or unarchives a pinned binding. */
  pinned: z.boolean().optional(),
  /** When the lifecycle last archived the channel; null/absent while active. */
  archivedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ChannelBindingListSchema = z.object({
  data: z.array(ChannelBindingSchema),
});

export const CreateChannelBindingSchema = z.object({
  channelId: z.string().min(1),
  channelType: ChannelTypeEnum,
  bindingPurpose: BindingPurposeEnum,
  gameId: z.number().int().nullable().optional(),
  config: ChannelBindingConfigSchema.optional(),
});

export const UpdateChannelBindingSchema = z.object({
  config: ChannelBindingConfigSchema.optional(),
  bindingPurpose: BindingPurposeEnum.optional(),
  /**
   * ROK-1416: reassign/clear the bound game from the admin edit form.
   * Omitted = leave the game unchanged; explicit `null` = clear it (the guard
   * 400s a monitor cleared to null); a number = reassign to that game.
   */
  gameId: z.number().int().nullable().optional(),
  /** ROK-1428: pin/unpin an auto-managed binding (400 on a manual one). */
  pinned: z.boolean().optional(),
});

export type BindingPurpose = z.infer<typeof BindingPurposeEnum>;
export type ChannelType = z.infer<typeof ChannelTypeEnum>;
export type ChannelBindingConfig = z.infer<typeof ChannelBindingConfigSchema>;
export type ChannelBindingDto = z.infer<typeof ChannelBindingSchema>;
export type ChannelBindingListDto = z.infer<typeof ChannelBindingListSchema>;
export type CreateChannelBindingDto = z.infer<
  typeof CreateChannelBindingSchema
>;
export type UpdateChannelBindingDto = z.infer<
  typeof UpdateChannelBindingSchema
>;

// ─── ROK-1415: (channelType, bindingPurpose, gameId) invariant ──────────────
// A (voice, game-voice-monitor, gameId=NULL) triple makes Quick Play
// permanently inert. This is the single source of truth for the invariant,
// shared by the API service guard and the admin web form so they cannot drift.

/** A rejected binding triple: which rule broke, which field to blame, and why. */
export type BindingTripleViolation = {
  code:
    | 'BINDING_MONITOR_REQUIRES_GAME'
    | 'BINDING_QP_REQUIRES_GAME'
    | 'BINDING_STREAM_FORBIDS_GAME'
    | 'BINDING_PURPOSE_WRONG_CHANNEL_TYPE';
  field: 'gameId' | 'bindingPurpose';
  message: string;
};

/**
 * Classify a merged post-write binding triple. Returns null when legal.
 * `gameId` is tested with `!= null`, NEVER truthiness — gameId 0 is a real game.
 * The rule is deliberately narrow: (voice, general-lobby, <any gameId>) stays
 * legal because a lobby resolves its game from presence at join time and
 * rejecting a live prod shape would convert a hygiene fix into an outage.
 */
const MONITOR_REQUIRES_GAME: BindingTripleViolation = {
  code: 'BINDING_MONITOR_REQUIRES_GAME',
  field: 'gameId',
  message:
    'A Game Voice Monitor binding must have a game. Pick a game, or ' +
    'change the purpose to General Lobby (which auto-detects the game ' +
    'from Discord Rich Presence).',
};

const QP_REQUIRES_GAME: BindingTripleViolation = {
  code: 'BINDING_QP_REQUIRES_GAME',
  field: 'gameId',
  message: 'A Quick Play Announcements binding must have a game.',
};

const STREAM_FORBIDS_GAME: BindingTripleViolation = {
  code: 'BINDING_STREAM_FORBIDS_GAME',
  field: 'gameId',
  message:
    'A Stream Announcements binding cannot have a game. It announces every ' +
    'stream of opted-in players.',
};

export function classifyBindingTriple(
  channelType: ChannelType,
  bindingPurpose: BindingPurpose,
  gameId: number | null | undefined,
): BindingTripleViolation | null {
  // ROK-1471: a forum is the LFG board and nothing else, and the LFG board is
  // only ever a forum — a thread cannot be posted into text or voice.
  if (channelType === 'forum' || bindingPurpose === 'lfg-board') {
    return channelType === 'forum' && bindingPurpose === 'lfg-board'
      ? null
      : wrongChannelType(channelType, bindingPurpose);
  }
  if (channelType === 'voice') {
    if (isTextPurpose(bindingPurpose)) {
      return wrongChannelType(channelType, bindingPurpose);
    }
    return bindingPurpose === 'game-voice-monitor' && gameId == null
      ? MONITOR_REQUIRES_GAME
      : null;
  }
  // text channels carry announcements; Quick Play announcements need a game
  if (bindingPurpose === 'game-announcements') return null;
  if (bindingPurpose === 'quick-play-announcements') {
    return gameId == null ? QP_REQUIRES_GAME : null;
  }
  // ROK-2412: stream announcements cover every stream, so a game is refused.
  if (bindingPurpose === 'stream-announcements') {
    return gameId != null ? STREAM_FORBIDS_GAME : null;
  }
  return wrongChannelType(channelType, bindingPurpose);
}

/** The purposes a text channel can carry (ROK-1766, ROK-2412). */
export function isTextPurpose(purpose: BindingPurpose): boolean {
  return (
    purpose === 'game-announcements' ||
    purpose === 'quick-play-announcements' ||
    purpose === 'stream-announcements'
  );
}

function wrongChannelType(
  channelType: ChannelType,
  bindingPurpose: BindingPurpose,
): BindingTripleViolation {
  return {
    code: 'BINDING_PURPOSE_WRONG_CHANNEL_TYPE',
    field: 'bindingPurpose',
    message:
      `A ${channelType} channel cannot use the '${bindingPurpose}' purpose. ` +
      'Text channels use Announcements, Quick Play Announcements or Stream ' +
      'Announcements; voice channels use Game Voice ' +
      'Monitor or General Lobby; forum channels use LFG board.',
  };
}

/** Canonical derivation. `!= null`, NOT truthiness — gameId 0 is a real game. */
export function deriveBindingPurpose(
  channelType: ChannelType,
  gameId: number | null | undefined,
): BindingPurpose {
  if (channelType === 'forum') return 'lfg-board';
  return channelType === 'voice'
    ? gameId != null
      ? 'game-voice-monitor'
      : 'general-lobby'
    : 'game-announcements';
}

/**
 * AC5 — drop config keys that no longer apply once the purpose resolves. Pure;
 * returns a fresh object. `allowJustChatting` is General-Lobby-only; a text
 * announcements channel (plain or Quick Play, ROK-1766) carries none of the
 * voice-monitor tuning keys; neither does Stream Announcements (ROK-2412).
 *
 * Shared by the api write path (the backstop) and the admin edit form, so the
 * client and server prune cannot drift apart (TDB:261).
 */
export function pruneConfigForPurpose(
  config: ChannelBindingConfig | null | undefined,
  purpose: BindingPurpose,
): ChannelBindingConfig {
  const pruned: ChannelBindingConfig = { ...(config ?? {}) };
  if (purpose !== 'general-lobby') delete pruned.allowJustChatting;
  if (isTextPurpose(purpose)) {
    delete pruned.minPlayers;
    delete pruned.autoClose;
    delete pruned.gracePeriod;
  }
  return pruned;
}
