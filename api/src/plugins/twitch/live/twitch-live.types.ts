/**
 * ROK-2410 — the Twitch live set and the in-process stream events.
 * Event names and payload types are re-exported from the plugin's `index.ts`
 * (ROK-2411 / ROK-2412 import them from there).
 */

/** One live player in `twitch:live:v1`. Title, game and viewers are never stored. */
export interface TwitchLiveSetEntry {
  userId: number;
  /** Helix broadcaster `user_id`. */
  twitchUserId: string;
  /** Helix `user_login` (lowercase). */
  login: string;
  /** Helix `user_name`. */
  displayName: string;
  /** Helix stream `id`. */
  streamId: string;
  /** Helix `started_at` (ISO). */
  startedAt: string;
}

/** The JSON stored in `twitch:live:v1`. */
export interface TwitchLiveSnapshot {
  /** ISO time the tick wrote the set. */
  at: string;
  entries: TwitchLiveSetEntry[];
}

/**
 * EventEmitter2 names, emitted after the Redis write succeeds. Listeners own
 * their errors: a sync throw is caught and logged by the poll, an async
 * rejection is never awaited.
 */
export const TWITCH_STREAM_EVENTS = {
  WENT_LIVE: 'twitch.stream.went-live',
  WENT_OFFLINE: 'twitch.stream.went-offline',
} as const;

/** Payload of `twitch.stream.went-live`. */
export interface TwitchWentLiveEvent {
  /** Raid Ledger user id. */
  userId: number;
  /** Helix broadcaster `user_id`. */
  twitchUserId: string;
  login: string;
  /** Helix `user_name`. */
  displayName: string;
  streamId: string;
  startedAt: string;
  /** From this tick's Helix response, in memory only. */
  title: string;
  gameName: string;
  /** Helix `game_id` (the Twitch category); empty when the stream has none. */
  gameId: string;
  /** The link row had a `twitch_user_id` (ROK-2411 verified it). */
  verified: boolean;
}

/**
 * Payload of `twitch.stream.went-offline`, taken from the previous set. The
 * user may no longer exist (account deleted while live): listeners tolerate it.
 */
export interface TwitchWentOfflineEvent {
  userId: number;
  twitchUserId: string;
  login: string;
  displayName: string;
  streamId: string;
  startedAt: string;
}
