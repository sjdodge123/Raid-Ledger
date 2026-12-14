/**
 * ROK-2458 §2 — the recompose triggers: per-guild debounce (30 s quiet, 2 min
 * max), inactive-plugin no-op (handlers and pending timers), lifecycle → every
 * enabled guild, signup → the event's own guild only when it is enabled.
 */
import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type { Db } from './guild-ingame-text.queries';
import * as queries from './guild-motd-events.queries';
import {
  GuildMotdEventsListener,
  MOTD_RECOMPOSE_MAX_WAIT_MS,
  MOTD_RECOMPOSE_QUIET_MS,
} from './guild-motd-events.listener';
import type { GuildMotdEventsService } from './guild-motd-events.service';

jest.mock('./guild-motd-events.queries', () => ({
  findMotdFollowingGuildIds: jest.fn(),
  findEventGuildId: jest.fn(),
}));

const enabledIds = jest.mocked(queries.findMotdFollowingGuildIds);
const eventGuild = jest.mocked(queries.findEventGuildId);

let active = true;
const recompose = jest.fn<Promise<boolean>, [number]>();
let listener: GuildMotdEventsListener;

/** Let the awaited query mocks settle without advancing fake time. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
  jest.useFakeTimers();
  active = true;
  recompose.mockReset().mockResolvedValue(true);
  enabledIds.mockReset().mockResolvedValue([1, 2]);
  eventGuild.mockReset().mockResolvedValue(2);
  const registry = {
    isActive: () => active,
  } as unknown as PluginRegistryService;
  const service = { recompose } as unknown as GuildMotdEventsService;
  listener = new GuildMotdEventsListener({} as Db, registry, service);
});

afterEach(() => {
  listener.onModuleDestroy();
  jest.useRealTimers();
});

describe('GuildMotdEventsListener', () => {
  it('declares its hub behaviour for the ownership guard', () => {
    expect(listener.hubBehaviour).toBe('guild-motd-events');
    expect(listener.ownerPluginId).toBe('blizzard');
  });

  it('a lifecycle event schedules every enabled guild once, after 30 s quiet', async () => {
    await listener.onUpdated();
    jest.advanceTimersByTime(MOTD_RECOMPOSE_QUIET_MS - 1);
    expect(recompose).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await flush();
    expect(recompose.mock.calls).toEqual([[1], [2]]);
  });

  it('a burst collapses into one recompose per guild', async () => {
    for (let i = 0; i < 5; i++) {
      await listener.onCreated();
      jest.advanceTimersByTime(10_000);
    }
    jest.advanceTimersByTime(MOTD_RECOMPOSE_QUIET_MS);
    await flush();
    expect(recompose.mock.calls).toEqual([[1], [2]]);
  });

  it('a never-quiet burst still fires 2 minutes after its first trigger', async () => {
    listener.schedule(7);
    for (let t = 0; t < MOTD_RECOMPOSE_MAX_WAIT_MS - 20_000; t += 20_000) {
      jest.advanceTimersByTime(20_000);
      listener.schedule(7);
    }
    expect(recompose).not.toHaveBeenCalled();
    jest.advanceTimersByTime(20_000);
    await flush();
    expect(recompose.mock.calls).toEqual([[7]]);
  });

  it('a signup schedules only the event’s own guild, when it is enabled', async () => {
    await listener.onSignupCreated({ eventId: 42 });
    jest.advanceTimersByTime(MOTD_RECOMPOSE_QUIET_MS);
    await flush();
    expect(eventGuild).toHaveBeenCalledWith(expect.anything(), 42);
    expect(recompose.mock.calls).toEqual([[2]]);
  });

  it('a signup on a guild with the switch off or an untagged event schedules nothing', async () => {
    eventGuild.mockResolvedValueOnce(9).mockResolvedValueOnce(null);
    await listener.onSignupUpdated({ eventId: 1 });
    await listener.onConfirmationsReset({ eventId: 2 });
    await listener.onSignupDeleted({ nope: true });
    jest.advanceTimersByTime(MOTD_RECOMPOSE_MAX_WAIT_MS);
    await flush();
    expect(recompose).not.toHaveBeenCalled();
  });

  it('an inactive plugin: handlers do nothing', async () => {
    active = false;
    await listener.onDeleted();
    await listener.onSignupCreated({ eventId: 42 });
    jest.advanceTimersByTime(MOTD_RECOMPOSE_MAX_WAIT_MS);
    await flush();
    expect(enabledIds).not.toHaveBeenCalled();
    expect(recompose).not.toHaveBeenCalled();
  });

  it('an inactive plugin: a pending timer re-checks and does not recompose', async () => {
    await listener.onCancelled();
    active = false;
    jest.advanceTimersByTime(MOTD_RECOMPOSE_QUIET_MS);
    await flush();
    expect(recompose).not.toHaveBeenCalled();
  });

  it('onModuleDestroy clears every pending timer: nothing fires afterwards', async () => {
    await listener.onUpdated();
    listener.schedule(9);
    expect(jest.getTimerCount()).toBe(3);
    listener.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(MOTD_RECOMPOSE_MAX_WAIT_MS);
    await flush();
    expect(recompose).not.toHaveBeenCalled();
  });

  it('a handler still awaiting its query when the app closes arms no timer', async () => {
    const inFlight = listener.onUpdated();
    listener.onModuleDestroy();
    await inFlight;
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(MOTD_RECOMPOSE_MAX_WAIT_MS);
    await flush();
    expect(recompose).not.toHaveBeenCalled();
  });
});
