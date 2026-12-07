import { diffLiveSets } from './twitch-live-diff.helpers';
import type { TwitchLiveSetEntry } from './twitch-live.types';

function entry(userId: number, streamId: string): TwitchLiveSetEntry {
  return {
    userId,
    twitchUserId: `tw${userId}`,
    login: `login${userId}`,
    displayName: `Login${userId}`,
    streamId,
    startedAt: '2026-12-05T10:00:00Z',
  };
}

const summary = (prev: TwitchLiveSetEntry[], next: TwitchLiveSetEntry[]) =>
  diffLiveSets(prev, next).map(
    (t) => `${t.kind}:${t.entry.userId}:${t.entry.streamId}`,
  );

describe('ROK-2410 diffLiveSets', () => {
  it('Given prev {1:s1} next {1:s1, 2:s2}, Then went-live [2]', () => {
    expect(summary([entry(1, 's1')], [entry(1, 's1'), entry(2, 's2')])).toEqual(
      ['live:2:s2'],
    );
  });

  it('Given prev {1:s1} next {}, Then went-offline [1]', () => {
    expect(summary([entry(1, 's1')], [])).toEqual(['offline:1:s1']);
  });

  it('Given prev {1:s1} next {1:s9}, Then offline(s1) then live(s9)', () => {
    expect(summary([entry(1, 's1')], [entry(1, 's9')])).toEqual([
      'offline:1:s1',
      'live:1:s9',
    ]);
  });

  it('Given equal sets, Then nothing', () => {
    const set = [entry(1, 's1'), entry(2, 's2')];
    expect(summary(set, [...set])).toEqual([]);
  });

  it('Given an empty prev, Then every entry goes live', () => {
    expect(summary([], [entry(1, 's1'), entry(2, 's2')])).toEqual([
      'live:1:s1',
      'live:2:s2',
    ]);
  });
});
