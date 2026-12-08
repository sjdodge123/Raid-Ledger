/**
 * ROK-2446 — the AI chat session sweep starts lazily on the first session, so
 * no interval runs at boot while the ai plugin is off.
 */
import {
  SESSION_SWEEP_INTERVAL_MS,
  SESSION_TTL_MS,
} from '../ai-chat.constants';
import type { TreeSession } from '../tree/tree.types';
import { AiChatSessionStore } from './session-store';

function session(): TreeSession {
  return {
    currentPath: 'events',
    isOperator: false,
    userId: 1,
    lastActiveAt: Date.now(),
  };
}

describe('AiChatSessionStore sweep timer (ROK-2446)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('starts no interval before the first session is set', () => {
    new AiChatSessionStore();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('starts exactly one interval across two sets', () => {
    const store = new AiChatSessionStore();
    store.set('u1', session());
    store.set('u2', session());
    expect(jest.getTimerCount()).toBe(1);
    store.stop();
  });

  it('stop clears the interval and every session', () => {
    const store = new AiChatSessionStore();
    store.set('u1', session());
    store.stop();
    expect(jest.getTimerCount()).toBe(0);
    expect(store.get('u1')).toBeNull();
  });

  it('the sweep it starts drops an expired session', () => {
    const store = new AiChatSessionStore();
    store.set('u1', session());
    jest.advanceTimersByTime(SESSION_TTL_MS + SESSION_SWEEP_INTERVAL_MS);
    expect(store.get('u1')).toBeNull();
    store.stop();
  });
});
