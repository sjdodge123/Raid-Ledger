/**
 * ROK-2410 — Redis keys, timings and the cron name of the Twitch live poll.
 * Live state lives in Redis only; nothing about a stream touches Postgres.
 */

/** SchedulerRegistry / Jobs-page name — matches `@Cron` and the hub manifest. */
export const TWITCH_LIVE_JOB_NAME = 'TwitchLivePoll_tick';

/** The current live set: JSON `TwitchLiveSnapshot`. */
export const TWITCH_LIVE_KEY = 'twitch:live:v1';
/** 2.5 poll intervals, so one missed tick does not blank every badge. */
export const TWITCH_LIVE_TTL_SECONDS = 300;

/** Guards overlapping ticks and multiple api replicas. */
export const TWITCH_LIVE_LOCK_KEY = 'twitch:live:lock';
export const TWITCH_LIVE_LOCK_TTL_SECONDS = 110;

/** Helix Get Streams. */
export const HELIX_STREAMS_URL = 'https://api.twitch.tv/helix/streams';
/** Max values (user_id or user_login) per Helix request. */
export const HELIX_BATCH_SIZE = 100;
export const HELIX_TIMEOUT_MS = 8_000;

/**
 * DEMO_MODE fixture hash (`userId` → Helix-style login), written only by
 * `POST /admin/test/twitch/live` and merged into the live route only when
 * DEMO_MODE is on (spec L9: a fleet env with real keys would otherwise lose
 * seeded state to the next tick).
 */
export const TWITCH_LIVE_FIXTURE_KEY = 'twitch:live:fixture';
export const TWITCH_LIVE_FIXTURE_TTL_SECONDS = 3_600;
