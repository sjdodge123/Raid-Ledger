/** ROK-2410 — the Streaming card's three fields and its one Save button (approved mockup, option A). */
import type { JSX } from 'react';
import { STREAM_PLATFORMS, type StreamLinkDto, type StreamPlatform } from '@raid-ledger/contract';
import { Button } from '../../components/ui/button';
import { Field } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { StreamPlatformGlyph } from './stream-platform-glyph';
import { STREAM_PLATFORM_LABELS, STREAM_PLATFORM_PLACEHOLDERS } from './stream-platforms';
import { useStreamLinksForm } from './use-stream-links-form';

const KICK_HINT = 'All optional. Your live badge comes from Twitch only.';

function StreamLinkField({ platform, value, error, disabled, onChange, onBlur }: {
    platform: StreamPlatform; value: string; error: string | undefined; disabled: boolean;
    onChange: (value: string) => void; onBlur: () => void;
}): JSX.Element {
    return (
        <Field label={STREAM_PLATFORM_LABELS[platform]} error={error} hint={platform === 'kick' ? KICK_HINT : undefined}>
            <Input
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onBlur={onBlur}
                disabled={disabled}
                placeholder={STREAM_PLATFORM_PLACEHOLDERS[platform]}
                leading={<StreamPlatformGlyph platform={platform} />}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
            />
        </Field>
    );
}

export function StreamLinksForm({ links }: { links: readonly StreamLinkDto[] }): JSX.Element {
    const form = useStreamLinksForm(links);
    return (
        <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void form.save(); }}>
            {STREAM_PLATFORMS.map((platform) => (
                <StreamLinkField
                    key={platform}
                    platform={platform}
                    value={form.drafts[platform]}
                    error={form.errors[platform]}
                    disabled={form.saving}
                    onChange={(value) => form.setDraft(platform, value)}
                    onBlur={() => form.validate(platform)}
                />
            ))}
            <div className="flex justify-end">
                <Button type="submit" variant="primary" loading={form.saving} loadingLabel="Saving…" disabled={!form.dirty}>
                    Save
                </Button>
            </div>
        </form>
    );
}
