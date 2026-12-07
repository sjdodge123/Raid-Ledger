/**
 * Redis mock EVAL (split out of `redis-mock.ts` for the 300-line cap,
 * ROK-2425): implements ONLY the scripts the codebase sends — the
 * compare-and-delete lease release, the fixed-window counter and the fenced
 * set-if-lease-held publish. Anything else rejects loudly so a new script
 * cannot silently no-op in integration tests.
 */
import {
  COMPARE_AND_DELETE_LUA,
  INCR_FIXED_WINDOW_LUA,
  SET_IF_LEASE_HELD_LUA,
} from '../redis-lease';

type Args = (string | number)[];

function incrFixedWindow(
  store: Map<string, string>,
  expiries: Map<string, number>,
  [key, seconds]: Args,
): number {
  const k = String(key);
  const next = parseInt(store.get(k) ?? '0', 10) + 1;
  store.set(k, String(next));
  if (!expiries.has(k)) expiries.set(k, Date.now() + Number(seconds) * 1000);
  return next;
}

function compareAndDelete(
  store: Map<string, string>,
  expiries: Map<string, number>,
  [key, token]: Args,
): number {
  const k = String(key);
  if (store.get(k) !== String(token)) return 0;
  store.delete(k);
  expiries.delete(k);
  return 1;
}

/** `[0]` when the lease is lost, else `[1, previous]` — null for a missing key, as ioredis reports a nil. */
function setIfLeaseHeld(
  store: Map<string, string>,
  expiries: Map<string, number>,
  [lease, target, token, value, seconds]: Args,
): [0] | [1, string | null] {
  if (store.get(String(lease)) !== String(token)) return [0];
  const k = String(target);
  const prev = store.get(k) ?? null;
  store.set(k, String(value));
  expiries.set(k, Date.now() + Number(seconds) * 1000);
  return [1, prev];
}

export function mockRedisEval(
  store: Map<string, string>,
  expiries: Map<string, number>,
) {
  return (script: string, numKeys: number, ...rest: Args) => {
    if (script === INCR_FIXED_WINDOW_LUA && numKeys === 1) {
      return Promise.resolve(incrFixedWindow(store, expiries, rest));
    }
    if (script === COMPARE_AND_DELETE_LUA && numKeys === 1) {
      return Promise.resolve(compareAndDelete(store, expiries, rest));
    }
    if (script === SET_IF_LEASE_HELD_LUA && numKeys === 2) {
      return Promise.resolve(setIfLeaseHeld(store, expiries, rest));
    }
    return Promise.reject(new Error('redis-mock: unsupported EVAL script'));
  };
}
