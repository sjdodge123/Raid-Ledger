/**
 * ROK-2412 — the go-live announcement opt-in under the Twitch row of the
 * Streaming card (spec "Web opt-in states", ruling on open question 8):
 * - no Twitch link, or the twitch plugin off → nothing;
 * - typed (unverified) link → nothing here: the row's own hint
 *   (`TWITCH_HINT_SAVED` in `twitch-verify-control.tsx`) already says that
 *   verifying is what gets you announced, and it shows only where Verify is
 *   offered (plugin active + verification available), so one line, no dead end;
 * - verified → the shared `Switch`, off by default; it is disabled while the
 *   PUT is in flight and shows the pending value; a failure falls back to the
 *   stored value and toasts the server's message.
 */
import { useId, type JSX } from 'react';
import { TWITCH_PLUGIN_ID, type StreamLinkDto } from '@raid-ledger/contract';
import { Switch } from '../../components/ui/switch';
import { toast } from '../../lib/toast';
import { usePluginStore } from '../../stores/plugin-store';
import { useTwitchAnnounceOptIn } from './use-twitch-announce-opt-in';

export const TWITCH_ANNOUNCE_LABEL = 'Announce in Discord when I go live';
export const TWITCH_ANNOUNCE_DESCRIPTION = 'Posts in your community’s stream announcements channel each time you go live on Twitch.';

function AnnounceSwitchRow({ link }: { link: StreamLinkDto }): JSX.Element {
    const descriptionId = useId();
    const optIn = useTwitchAnnounceOptIn();
    const checked = optIn.isPending && optIn.variables !== undefined ? optIn.variables : link.announceOptIn;
    const onChange = (next: boolean): void => {
        optIn.mutate(next, {
            onError: (err) => toast.error(err.message || 'Could not save your announcement setting'),
        });
    };
    return (
        <div className="flex items-start justify-between gap-4" data-testid="twitch-announce">
            <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{TWITCH_ANNOUNCE_LABEL}</p>
                <p id={descriptionId} className="mt-1 text-xs text-muted">{TWITCH_ANNOUNCE_DESCRIPTION}</p>
            </div>
            <Switch checked={checked} onChange={onChange} label={TWITCH_ANNOUNCE_LABEL} disabled={optIn.isPending}
                aria-describedby={descriptionId} testId="twitch-announce-switch" className="mt-0.5" />
        </div>
    );
}

/** Mounted under the Twitch row; `link` is the viewer's stored Twitch link (if any). */
export function TwitchAnnounceOptIn({ link }: { link: StreamLinkDto | undefined }): JSX.Element | null {
    const pluginOn = usePluginStore((s) => s.activeSlugs.has(TWITCH_PLUGIN_ID));
    if (!link?.verified || !pluginOn) return null;
    return <AnnounceSwitchRow link={link} />;
}
