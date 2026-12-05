/**
 * ROK-2410 — pure diff of two live sets, keyed by Raid Ledger user id.
 * In next only → went-live; in prev only → went-offline; same user with a new
 * stream id → went-offline(old) then went-live(new); same stream → nothing.
 */
import type { TwitchLiveSetEntry } from './twitch-live.types';

export type LiveTransition =
  | { kind: 'live'; entry: TwitchLiveSetEntry }
  | { kind: 'offline'; entry: TwitchLiveSetEntry };

export function diffLiveSets(
  prev: readonly TwitchLiveSetEntry[],
  next: readonly TwitchLiveSetEntry[],
): LiveTransition[] {
  const prevById = new Map(prev.map((e) => [e.userId, e]));
  const nextById = new Map(next.map((e) => [e.userId, e]));
  const out: LiveTransition[] = [];
  for (const old of prevById.values()) {
    const now = nextById.get(old.userId);
    if (!now || now.streamId !== old.streamId) {
      out.push({ kind: 'offline', entry: old });
    }
  }
  for (const now of nextById.values()) {
    const old = prevById.get(now.userId);
    if (!old || old.streamId !== now.streamId) {
      out.push({ kind: 'live', entry: now });
    }
  }
  return out;
}
