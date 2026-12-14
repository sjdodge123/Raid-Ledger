/**
 * ROK-2412 — DEMO_MODE fixtures for the go-live announcement smoke.
 *
 * The companion bot can never be live on Twitch, and CI has no Twitch keys,
 * so the smoke marks a seeded user's Twitch link verified through ROK-2411's
 * fixture and emits the same `twitch.stream.went-live` event the live poll
 * emits. Both endpoints are admin-guarded and DEMO_MODE only.
 */
import type { ApiClient } from "./api.js";

/** `POST /admin/test/twitch/verified-link` body (ROK-2411). */
export interface TwitchVerifiedLink {
  userId: number;
  /** Digits only, 1..20. 409 when another user holds it. */
  twitchUserId: string;
  /** `[A-Za-z0-9_]{1,25}`; stored lower-cased. */
  login: string;
  announceOptIn?: boolean;
}

/** Mark `link.userId`'s Twitch link verified (installs + activates the plugin). */
export function setTwitchVerifiedLink(
  api: ApiClient,
  link: TwitchVerifiedLink,
): Promise<TwitchVerifiedLink & { verifiedAt: string }> {
  return api.post<TwitchVerifiedLink & { verifiedAt: string }>(
    "/admin/test/twitch/verified-link",
    link,
  );
}

/** `POST /admin/test/twitch/went-live` body — the flat went-live payload. */
export interface TwitchWentLive {
  userId: number;
  twitchUserId: string;
  login: string;
  displayName: string;
  streamId: string;
  startedAt: string;
  title: string;
  gameName: string;
  /** ROK-2462: the Twitch category id (a library game's cover is matched on it). */
  gameId?: string;
}

/** Emit went-live; answers after the announcer has finished (`emitAsync`). */
export function emitTwitchWentLive(
  api: ApiClient,
  live: TwitchWentLive,
): Promise<{ emitted: true }> {
  return api.post<{ emitted: true }>("/admin/test/twitch/went-live", live);
}

/** `POST /admin/test/twitch/went-offline` body (ROK-2462). */
export type TwitchWentOffline = Pick<
  TwitchWentLive,
  "userId" | "twitchUserId" | "login" | "displayName" | "streamId" | "startedAt"
>;

/** Emit went-offline; answers after the go-live card was edited to ENDED. */
export function emitTwitchWentOffline(
  api: ApiClient,
  live: TwitchWentLive,
): Promise<{ emitted: true }> {
  const { userId, twitchUserId, login, displayName, streamId, startedAt } = live;
  const body: TwitchWentOffline = { userId, twitchUserId, login, displayName, streamId, startedAt };
  return api.post<{ emitted: true }>("/admin/test/twitch/went-offline", body);
}
