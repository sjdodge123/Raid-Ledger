/**
 * ROK-2415 — the one go-live channel picker on Admin → Discord → Channels,
 * rendered through the `admin-discord-channels:selectors` slot (so it is gone
 * while the twitch plugin is off). Built like "Lineup Channel"; None turns
 * go-live posts off. A saved channel missing from the list shows as None (U1).
 */
import { ChannelSelector } from '../../components/admin/channel-selector';
import { toast } from '../../lib/toast';
import { useStreamAnnounceChannel } from './use-stream-announce-channel';

export interface StreamAnnounceChannelSelectorProps {
    channels: { id: string; name: string }[];
}

export function StreamAnnounceChannelSelector({ channels }: StreamAnnounceChannelSelectorProps) {
    const { channel, setChannel } = useStreamAnnounceChannel();
    if (!channels.length) return null;
    return <ChannelSelector id="discordStreamAnnounceChannel" label="Stream Announcements Channel" channels={channels}
        value={channel.data?.channelId ?? ''} isPending={setChannel.isPending} prefix="#"
        clearLabel="None — go-live posts are off"
        hint="Where the bot posts when a player who opted in goes live on Twitch. Leave it on None to turn go-live posts off."
        onChange={async (v) => {
            await setChannel.mutateAsync(v);
            toast.success(v ? 'Stream announcements channel updated' : 'Stream announcements turned off');
        }}
        onError={() => toast.error('Failed to update stream announcements channel')} />;
}
