/** ROK-2410 — the Streaming card's three fields and its one Save button (approved mockup, option A). ROK-2411: the Twitch row verifies. */
import type { JSX } from 'react';
import { STREAM_PLATFORMS, type StreamLinkDto } from '@raid-ledger/contract';
import { Button } from '../../components/ui/button';
import { StreamLinkField, type StreamLinkFieldProps } from './stream-link-field';
import { TwitchLinkRow } from './twitch-verify-control';
import { useStreamLinksForm } from './use-stream-links-form';

const KICK_HINT = 'All optional. Your live badge comes from Twitch only.';

export function StreamLinksForm({ links }: { links: readonly StreamLinkDto[] }): JSX.Element {
    const form = useStreamLinksForm(links);
    return (
        <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void form.save(); }}>
            {STREAM_PLATFORMS.map((platform) => {
                const field: StreamLinkFieldProps = {
                    platform,
                    value: form.drafts[platform],
                    error: form.errors[platform],
                    disabled: form.saving,
                    hint: platform === 'kick' ? KICK_HINT : undefined,
                    onChange: (value) => form.setDraft(platform, value),
                    onBlur: () => form.validate(platform),
                };
                if (platform !== 'twitch') return <StreamLinkField key={platform} {...field} />;
                const link = links.find((l) => l.platform === 'twitch');
                return <TwitchLinkRow key={platform} link={link} field={field} />;
            })}
            <div className="flex justify-end">
                <Button type="submit" variant="primary" loading={form.saving} loadingLabel="Saving…" disabled={!form.dirty}>
                    Save
                </Button>
            </div>
        </form>
    );
}
