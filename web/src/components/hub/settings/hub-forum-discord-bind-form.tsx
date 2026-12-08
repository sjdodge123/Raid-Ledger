/**
 * ROK-2208 Q10 (option c, RULED 2026-11-16) — the unbound "Discord forum"
 * form: the preflight Ready / Missing line (or the bot-offline line), the
 * list `RadioGroup` shared `#event-planning` (preselected while it has a free
 * tag slot; disabled with the reason once full) vs this hub's own channel
 * (segmented Create / Use existing), the visibility acknowledgement naming
 * the chosen channel (R1), and "Turn on sync", disabled until ticked and
 * nothing is missing. Any change of target, mode, forum or name clears the
 * tick, so it always covers the channel shown. "Use an existing forum"
 * starts with no forum picked. Bind errors render in plain words; a
 * reserved own name shows on the name field. ROK-2432: turning sync on starts
 * a job — while it runs "Turn on sync" is loading, every control is disabled
 * and a status line names the step; on done the section swaps to the bound
 * view; a failure shows in the error line. A page opened mid-bind shows it.
 */
import { useState, type JSX } from 'react';
import { Button } from '../../ui/button';
import { Checkbox } from '../../ui/checkbox';
import { forumDiscordAckLabel } from '../hub-copy';
import type { HubForumDiscordChannelOption, HubForumDiscordPreflight } from './hub-forum-discord-api';
import { OwnPick, ReadyLine, TargetPick } from './hub-forum-discord-bind-parts';
import {
    canTurnOn, chosenChannelName, initialForumChoice, missingFor, toPutInput, type ForumDiscordChoice,
} from './hub-forum-discord-choice';
import { nameFieldError } from './hub-forum-discord-errors';
import { useBindFlow, type BindFlow } from './use-hub-forum-discord-bind-flow';

function PreflightLine({ preflight, missing }: { preflight: HubForumDiscordPreflight; missing: readonly string[] }): JSX.Element {
    if (!preflight.botOnline) {
        return <p className="text-sm text-muted" data-testid="hub-forum-discord-offline">The Discord bot is offline. You can turn on sync once it’s back.</p>;
    }
    return <ReadyLine missing={missing} ready="The bot can create and manage forum posts, threads and webhooks here." testId="hub-forum-discord-preflight" />;
}

/** One line at a time: the running step, else the error. */
function BindStatusLine({ flow }: { flow: BindFlow }): JSX.Element | null {
    if (flow.progress) return <p role="status" className="text-sm text-secondary" data-testid="hub-forum-discord-bind-progress">{flow.progress}</p>;
    if (flow.alert) return <p role="alert" className="text-sm text-danger" data-testid="hub-forum-discord-bind-error">{flow.alert}</p>;
    return null;
}

export interface HubForumDiscordBindFormProps {
    guildId: number;
    preflight: HubForumDiscordPreflight;
    /** Forum channels for "Use an existing forum"; empty while the bot is offline. */
    channels: readonly HubForumDiscordChannelOption[];
}

/** The opt-in form; the caller renders it only for viewers who may bind. */
export function HubForumDiscordBindForm({ guildId, preflight, channels }: HubForumDiscordBindFormProps): JSX.Element {
    const [choice, setChoice] = useState<ForumDiscordChoice>(() => initialForumChoice(preflight));
    const [ack, setAck] = useState(false);
    const flow = useBindFlow(guildId);
    const update = (next: Partial<ForumDiscordChoice>): void => {
        setChoice({ ...choice, ...next });
        setAck(false);
        flow.clear();
    };
    const missing = missingFor(choice, preflight, channels);
    return (
        <div className="flex flex-col gap-3" data-testid="hub-forum-discord-form">
            <PreflightLine preflight={preflight} missing={missing} />
            <TargetPick preflight={preflight} value={choice.target} disabled={!preflight.botOnline || flow.running} onChange={(target) => update({ target })} />
            {choice.target === 'own' && preflight.botOnline && (
                <OwnPick choice={choice} channels={channels} nameError={nameFieldError(flow.postError, choice.name)} disabled={flow.running} onChange={update} />
            )}
            <Checkbox label={forumDiscordAckLabel(chosenChannelName(choice, preflight, channels))} checked={ack} disabled={flow.running}
                data-testid="hub-forum-discord-ack" onChange={(e) => setAck(e.target.checked)} />
            <BindStatusLine flow={flow} />
            <div>
                <Button size="sm" onClick={() => flow.start(toPutInput(choice))} disabled={!canTurnOn(choice, ack, preflight, channels)}
                    loading={flow.running} data-testid="hub-forum-discord-turn-on">Turn on sync</Button>
            </div>
        </div>
    );
}
