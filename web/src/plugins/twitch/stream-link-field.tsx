/** ROK-2410 — one editable stream-link field (label, platform glyph, hint, inline error). */
import type { JSX, ReactNode } from 'react';
import type { StreamPlatform } from '@raid-ledger/contract';
import { Field } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { StreamPlatformGlyph } from './stream-platform-glyph';
import { STREAM_PLATFORM_LABELS, STREAM_PLATFORM_PLACEHOLDERS } from './stream-platforms';

export interface StreamLinkFieldProps {
    platform: StreamPlatform;
    value: string;
    error: string | undefined;
    disabled: boolean;
    hint?: ReactNode;
    className?: string | undefined;
    onChange: (value: string) => void;
    onBlur: () => void;
}

export function StreamLinkField(p: StreamLinkFieldProps): JSX.Element {
    return (
        <Field label={STREAM_PLATFORM_LABELS[p.platform]} error={p.error} hint={p.hint} className={p.className}>
            <Input
                value={p.value}
                onChange={(e) => p.onChange(e.target.value)}
                onBlur={p.onBlur}
                disabled={p.disabled}
                placeholder={STREAM_PLATFORM_PLACEHOLDERS[p.platform]}
                leading={<StreamPlatformGlyph platform={p.platform} />}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
            />
        </Field>
    );
}
