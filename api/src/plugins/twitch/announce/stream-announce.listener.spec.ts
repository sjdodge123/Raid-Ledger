import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type { TwitchWentLiveEvent } from '../live/twitch-live.types';
import { StreamAnnounceListener } from './stream-announce.listener';
import type { StreamAnnounceService } from './stream-announce.service';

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

function setup(active: boolean) {
  const announce = jest.fn().mockRejectedValue(new Error('db down'));
  const listener = new StreamAnnounceListener(
    { isActive: () => active } as unknown as PluginRegistryService,
    { announce } as unknown as StreamAnnounceService,
  );
  return { announce, listener };
}

describe('StreamAnnounceListener', () => {
  it('swallows an announcer rejection (never throws into the poll)', async () => {
    const { announce, listener } = setup(true);
    await expect(listener.handleWentLive(event)).resolves.toBeUndefined();
    expect(announce).toHaveBeenCalledWith(event);
  });

  it('plugin inactive → the announcer is never called', async () => {
    const { announce, listener } = setup(false);
    await listener.handleWentLive(event);
    expect(announce).not.toHaveBeenCalled();
  });
});
