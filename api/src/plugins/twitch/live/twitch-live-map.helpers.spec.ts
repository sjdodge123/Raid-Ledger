/**
 * ROK-2411 — the rename follow-up built by `mapStreamsToEntries`: a rename
 * is produced only for a verified row whose Helix login differs from the
 * stored handle, and carries the Twitch user id it matched on.
 */
import type { HelixStream } from './twitch-helix-streams.helpers';
import {
  mapStreamsToEntries,
  type TwitchLinkRow,
} from './twitch-live-map.helpers';

function stream(userId: string, login: string): HelixStream {
  return {
    id: `s-${userId}`,
    user_id: userId,
    user_login: login,
    user_name: login.toUpperCase(),
    game_id: '512710',
    game_name: 'Valheim',
    title: 'Raid night',
    type: 'live',
    started_at: '2026-12-05T10:00:00Z',
  };
}

const row = (r: Partial<TwitchLinkRow> & { id: number }): TwitchLinkRow => ({
  userId: r.id,
  handle: 'oldname',
  twitchUserId: null,
  ...r,
});

describe('ROK-2411 mapStreamsToEntries renames', () => {
  it('a verified row whose Helix login changed → one rename { id, login, twitchUserId }', () => {
    const out = mapStreamsToEntries(
      [row({ id: 1, twitchUserId: '111' })],
      [stream('111', 'NewName')],
    );
    expect(out.renames).toEqual([
      { id: 1, login: 'newname', twitchUserId: '111' },
    ]);
  });

  it('a verified row with an unchanged login (any case) → no rename', () => {
    const out = mapStreamsToEntries(
      [row({ id: 1, handle: 'samename', twitchUserId: '111' })],
      [stream('111', 'SameName')],
    );
    expect({ live: out.entries.length, renames: out.renames }).toEqual({
      live: 1,
      renames: [],
    });
  });

  it('an unverified row never produces a rename', () => {
    const out = mapStreamsToEntries(
      [row({ id: 1, handle: 'typed' })],
      [stream('999', 'Typed')],
    );
    expect({ live: out.entries.length, renames: out.renames }).toEqual({
      live: 1,
      renames: [],
    });
  });

  it('a verified row that is offline → no entry, no rename', () => {
    const out = mapStreamsToEntries(
      [row({ id: 1, twitchUserId: '111' })],
      [stream('222', 'oldname')],
    );
    expect({ live: out.entries.length, renames: out.renames }).toEqual({
      live: 0,
      renames: [],
    });
  });
});
