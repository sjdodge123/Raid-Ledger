import {
  ROSTER_PING_COOLDOWN_SECONDS,
  claimRosterPing,
  retryInSecFromPttl,
  rosterPingCooldownKey,
  type CooldownRedis,
} from './roster-ping.cooldown';

function fakeRedis(setResult: 'OK' | null, pttl = -2) {
  const set = jest.fn().mockResolvedValue(setResult);
  const pttlFn = jest.fn().mockResolvedValue(pttl);
  const redis: CooldownRedis = { set, pttl: pttlFn };
  return { redis, set, pttl: pttlFn };
}

const NOW = new Date('2026-12-01T12:00:00.000Z');

describe('roster ping cooldown (ROK-2390 R3)', () => {
  it('is ten minutes, keyed by event only', () => {
    expect(ROSTER_PING_COOLDOWN_SECONDS).toBe(600);
    expect(rosterPingCooldownKey({ eventId: 7 })).toBe(
      'event-roster-ping:cooldown:7',
    );
  });

  it('claims with SET NX EX 600 and the claim time as value', async () => {
    const { redis, set, pttl } = fakeRedis('OK');
    await expect(claimRosterPing(redis, { eventId: 7 }, NOW)).resolves.toEqual({
      claimed: true,
    });
    expect(set).toHaveBeenCalledWith(
      'event-roster-ping:cooldown:7',
      String(NOW.getTime()),
      'EX',
      600,
      'NX',
    );
    expect(pttl).not.toHaveBeenCalled();
  });

  it('a lost claim reports the seconds left, rounded up', async () => {
    const { redis, pttl } = fakeRedis(null, 240_500);
    await expect(claimRosterPing(redis, { eventId: 7 }, NOW)).resolves.toEqual({
      claimed: false,
      retryInSec: 241,
    });
    expect(pttl).toHaveBeenCalledWith('event-roster-ping:cooldown:7');
  });

  it('propagates a Redis error (the service fails closed)', async () => {
    const redis: CooldownRedis = {
      set: jest.fn().mockRejectedValue(new Error('down')),
      pttl: jest.fn(),
    };
    await expect(claimRosterPing(redis, { eventId: 7 }, NOW)).rejects.toThrow(
      'down',
    );
  });

  it.each([
    [600_000, 600],
    [1, 1],
    [0, 1],
    [-2, 1],
  ])('retryInSecFromPttl(%i) = %i', (pttl, sec) => {
    expect(retryInSecFromPttl(pttl)).toBe(sec);
  });
});

describe('rosterPingCooldownKey — polls', () => {
  it('a poll never shares a window with the event of the same id', () => {
    const poll = rosterPingCooldownKey({ matchId: 7 });
    expect(poll).toBe('event-roster-ping:cooldown:poll:7');
    expect(poll).not.toBe(rosterPingCooldownKey({ eventId: 7 }));
  });
});
