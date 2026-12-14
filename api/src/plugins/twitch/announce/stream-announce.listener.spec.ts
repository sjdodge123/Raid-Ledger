import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type {
  TwitchWentLiveEvent,
  TwitchWentOfflineEvent,
} from '../live/twitch-live.types';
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
  gameId: '',
  verified: true,
};
const off: TwitchWentOfflineEvent = {
  userId: 1,
  twitchUserId: 'tw-1',
  login: 'a',
  displayName: 'A',
  streamId: 's',
  startedAt: '2026-12-05T18:00:00Z',
};

function setup(active: boolean) {
  const announce = jest.fn().mockRejectedValue(new Error('db down'));
  const ended = jest.fn().mockRejectedValue(new Error('redis down'));
  const listener = new StreamAnnounceListener(
    { isActive: () => active } as unknown as PluginRegistryService,
    { announce, ended } as unknown as StreamAnnounceService,
  );
  return { announce, ended, listener };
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

  it('went-offline → the announcer ends the card; a rejection is swallowed (ROK-2462)', async () => {
    const { ended, listener } = setup(true);
    await expect(listener.handleWentOffline(off)).resolves.toBeUndefined();
    expect(ended).toHaveBeenCalledWith(off);
  });

  it('went-offline with the plugin inactive → nothing', async () => {
    const { ended, listener } = setup(false);
    await listener.handleWentOffline(off);
    expect(ended).not.toHaveBeenCalled();
  });
});
