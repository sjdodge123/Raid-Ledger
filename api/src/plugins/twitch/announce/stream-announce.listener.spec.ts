import type { TwitchWentLiveEvent } from '../live/twitch-live.types';
import { StreamAnnounceListener } from './stream-announce.listener';
import type { StreamAnnounceService } from './stream-announce.service';

describe('StreamAnnounceListener', () => {
  it('swallows an announcer rejection (never throws into the poll)', async () => {
    const announce = jest.fn().mockRejectedValue(new Error('db down'));
    const listener = new StreamAnnounceListener({
      announce,
    } as unknown as StreamAnnounceService);
    const event: TwitchWentLiveEvent = {
      userId: 1,
      twitchUserId: 'tw-1',
      login: 'a',
      displayName: 'A',
      streamId: 's',
      startedAt: '2026-12-05T18:00:00Z',
      title: 't',
      gameName: 'g',
      verified: true,
    };
    await expect(listener.handleWentLive(event)).resolves.toBeUndefined();
    expect(announce).toHaveBeenCalledWith(event);
  });
});
