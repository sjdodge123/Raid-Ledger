/**
 * ROK-2415 (AC6) — `pickCarryOverChannel(rows)`: given the legacy
 * `stream-announcements` binding rows oldest-first, return the channel id of
 * the first row the old announcer would have posted in (text, no game, no
 * series, active), else null.
 *
 * TDD: the helper module does not exist yet (fails by construction).
 */
import {
  pickCarryOverChannel,
  type CarryOverRow,
} from './stream-announce-carryover.helpers';

const row = (
  channelId: string,
  over: Partial<CarryOverRow> = {},
): CarryOverRow => ({
  guildId: 'guild-1',
  channelId,
  channelType: 'text',
  gameId: null,
  recurrenceGroupId: null,
  lifecycleState: 'active',
  ...over,
});

describe('pickCarryOverChannel (ROK-2415)', () => {
  it('returns the oldest qualifying row (the first in oldest-first order)', () => {
    expect(pickCarryOverChannel([row('A'), row('B')])).toBe('A');
  });

  it('skips archived, series-scoped, game-scoped and voice rows', () => {
    expect(
      pickCarryOverChannel([
        row('archived', { lifecycleState: 'archived' }),
        row('series', {
          recurrenceGroupId: '11111111-1111-4111-8111-111111111111',
        }),
        row('game', { gameId: 42 }),
        row('voice', { channelType: 'voice' }),
        row('plain'),
      ]),
    ).toBe('plain');
  });

  it('returns null when no row qualifies', () => {
    expect(
      pickCarryOverChannel([
        row('archived', { lifecycleState: 'archived' }),
        row('game', { gameId: 7 }),
      ]),
    ).toBeNull();
  });

  it('returns null when qualifying rows span more than one guild', () => {
    expect(
      pickCarryOverChannel([row('A'), row('B', { guildId: 'guild-2' })]),
    ).toBeNull();
  });

  it('ignores another guild whose rows do not qualify', () => {
    expect(
      pickCarryOverChannel([
        row('old', { guildId: 'guild-2', lifecycleState: 'archived' }),
        row('A'),
      ]),
    ).toBe('A');
  });

  it('returns null for no rows', () => {
    expect(pickCarryOverChannel([])).toBeNull();
  });
});
