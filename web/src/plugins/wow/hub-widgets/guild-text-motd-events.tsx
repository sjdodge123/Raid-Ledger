/**
 * ROK-2458 — the "Follow this week's events" part of the Guild message
 * editor (spec §5b): the `Switch` row with its hint and the `Not saved yet`
 * line; while the draft follows events, the `Opening line` `Input` (with the
 * shared `CharCounter`), the `Guild timezone` `Select` (the Pelican server
 * timezone idiom: community default first, UTC, then the curated list) and
 * the MOTD as a `locked` read-only preview. Every string comes from §5c.
 */
import { useId, type JSX } from 'react';
import { WOW_GUILD_MOTD_MAX, WOW_GUILD_MOTD_OPENER_MAX, type GuildMotdEvents } from '@raid-ledger/contract';
import { CharCounter } from '../../../components/ui/char-counter';
import { Field } from '../../../components/ui/field';
import { Input } from '../../../components/ui/input';
import { Select } from '../../../components/ui/select';
import { Switch } from '../../../components/ui/switch';
import { Textarea } from '../../../components/ui/textarea';
import { TIMEZONE_GROUPS, TIMEZONE_OPTIONS } from '../../../constants/timezones';
import { getTimezoneAbbr } from '../../../lib/timezone-utils';
import { FIELD_LABELS } from './guild-text.helpers';
import {
    MOTD_EVENTS_COPY as COPY, communityDefaultLabel, livePreview, timezonePendingHint, type MotdEventsDraft,
} from './guild-text-motd-events.copy';

const UTC_OPTION_LABEL = 'Coordinated Universal Time (UTC)';
const SHARED_LIST_HAS_UTC = TIMEZONE_OPTIONS.some((o) => o.id === 'UTC');

type SetEvents = (patch: Partial<MotdEventsDraft>) => void;

interface SwitchRowProps { draft: MotdEventsDraft; stored: GuildMotdEvents; onChange: SetEvents }

export function MotdEventsSwitchRow({ draft, stored, onChange }: SwitchRowProps): JSX.Element {
    const hintId = useId();
    return (
        <div className="flex items-start justify-between gap-4" data-testid="guild-text-motd-events">
            <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{COPY.switchLabel}</p>
                <p id={hintId} className="text-xs text-muted">{COPY.switchHint}</p>
                {draft.enabled !== stored.enabled && (
                    <p data-testid="guild-text-motd-events-unsaved" className="text-xs text-warning">{COPY.notSaved}</p>
                )}
            </div>
            <Switch checked={draft.enabled} onChange={(enabled) => onChange({ enabled })} label={COPY.switchLabel}
                aria-describedby={hintId} testId="guild-text-motd-events-switch" />
        </div>
    );
}

function OpenerField({ value, error, onChange }: { value: string; error: string | null; onChange: SetEvents }): JSX.Element {
    const countId = useId();
    return (
        <Field label={COPY.openerLabel} hint={COPY.openerHint} error={error ?? undefined}>
            <div className="w-full">
                <Input data-testid="guild-text-motd-opener" value={value} maxLength={WOW_GUILD_MOTD_OPENER_MAX}
                    placeholder="Raids need you!" aria-describedby={countId} onChange={(e) => onChange({ opener: e.target.value })} />
                <CharCounter id={countId} length={value.length} max={WOW_GUILD_MOTD_OPENER_MAX} testId="guild-text-motd-opener-count" />
            </div>
        </Field>
    );
}

function TimezoneField({ value, stored, onChange }: { value: string | null; stored: GuildMotdEvents; onChange: SetEvents }): JSX.Element {
    const current = value ?? '';
    const listed = current === '' || current === 'UTC' || TIMEZONE_OPTIONS.some((o) => o.id === current);
    // The preview is composed by the server for the saved zone, so an unsaved pick is called out here.
    const pickedAbbr = value === null ? stored.defaultTimezoneAbbr : getTimezoneAbbr(value);
    const pending = value !== stored.timezone && pickedAbbr !== stored.timezoneAbbr;
    return (
        <Field label={COPY.timezoneLabel} hint={pending ? timezonePendingHint(stored.timezoneAbbr, pickedAbbr) : COPY.timezoneHint}>
            <Select data-testid="guild-text-timezone" value={current}
                onChange={(e) => onChange({ timezone: e.target.value === '' ? null : e.target.value })}>
                <option value="">{communityDefaultLabel(stored.defaultTimezoneAbbr)}</option>
                {!listed && <option value={current}>{current}</option>}
                {!SHARED_LIST_HAS_UTC && <option value="UTC">{UTC_OPTION_LABEL}</option>}
                {TIMEZONE_GROUPS.map((group) => (
                    <optgroup key={group} label={group}>
                        {TIMEZONE_OPTIONS.filter((o) => o.group === group).map((o) => (
                            <option key={o.id} value={o.id}>{o.label} ({getTimezoneAbbr(o.id)})</option>
                        ))}
                    </optgroup>
                ))}
            </Select>
        </Field>
    );
}

function PreviewField({ stored, opener }: { stored: GuildMotdEvents; opener: string }): JSX.Element {
    return (
        <div data-testid="guild-text-field-motd">
            <Field label={FIELD_LABELS.motd} hint={COPY.previewHint}>
                <Textarea data-testid="guild-text-motd-preview" locked aria-readonly="true" rows={3} showCount
                    maxLength={WOW_GUILD_MOTD_MAX} value={livePreview(stored, opener)} />
            </Field>
        </div>
    );
}

interface SettingsProps { draft: MotdEventsDraft; stored: GuildMotdEvents; openerError: string | null; onChange: SetEvents }

/** Shown only while the draft follows events: opener, timezone, then the read-only MOTD preview. */
export function MotdEventsSettings({ draft, stored, openerError, onChange }: SettingsProps): JSX.Element {
    return (
        <>
            <OpenerField value={draft.opener} error={openerError} onChange={onChange} />
            <TimezoneField value={draft.timezone} stored={stored} onChange={onChange} />
            <PreviewField stored={stored} opener={draft.opener} />
        </>
    );
}
