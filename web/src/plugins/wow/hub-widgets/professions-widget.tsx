/**
 * ROK-1923 (epic ROK-1905 H8, widget W4) — WoW: Forever "Guild professions"
 * Overview card body. Each profession shows its member count and best known
 * skill; expanding it lists the members (linked to their character) with
 * skill and a short source note. Core draws the `WidgetCard` chrome; the
 * registration (`professions.register.ts`) gates it to members.
 */
import { useState, type JSX } from 'react';
import { OwnedCharacterLink } from '../../../components/hub/character-owner-name';
import { Button } from '../../../components/ui/button';
import type { HubWidgetCtx } from '../../hub-game-widgets';
import { professionMemberKey } from '../lib/profession-member-key';
import { OwnerNamesContext } from '../../../components/hub/character-owner-name.helpers';
import { useRosterInsights } from './use-roster-insights';
import { ProfessionsEmpty } from './professions-empty';
import { FreshnessFooter } from './freshness-footer';
import { FOCUS_RING } from '../../../components/ui/form-classes';
import { CRAFTERS_HASH } from '../hub/crafters/crafters.helpers';
import {
    bestMember, characterCount, charactersWithProfessions, formatSkill, memberCount, sortMembers, sourceLabel,
    type ProfessionMember, type RosterProfession,
} from './professions.helpers';

/** The Guild professions widget body (lazy-loaded). */
export default function ProfessionsWidget({ page }: Pick<HubWidgetCtx, 'page'>): JSX.Element {
    const { data, isPending, isError } = useRosterInsights(page.guild.id);
    if (isPending) return <div className="h-24 animate-pulse rounded-md bg-panel" />;
    if (isError) return <p role="alert" className="text-sm text-muted">Couldn't load professions.</p>;
    const professions = data.professions ?? [];
    if (professions.length === 0) return <ProfessionsEmpty gameId={page.guild.gameId} />;
    return (
        <div className="flex flex-col gap-3">
            <ul className="divide-y divide-edge" aria-label="Guild professions">
                <OwnerNamesContext.Provider value={data.ownerDiscordNames}>
                    {professions.map((p) => <ProfessionRow key={p.name} profession={p} />)}
                </OwnerNamesContext.Provider>
            </ul>
            <p data-testid="professions-footer" className="text-xs text-muted">
                {characterCount(charactersWithProfessions(professions))} with professions
            </p>
            {/* ROK-1790 (ruling 2026-11-12 Q4) — the full directory lives on the Crafters tab. */}
            <a href={CRAFTERS_HASH}
                className={`self-start rounded-sm text-sm font-medium text-foreground underline underline-offset-2 hover:opacity-80 ${FOCUS_RING}`}>
                See all crafters
            </a>
            {data.freshness.roster !== null && <FreshnessFooter freshness={data.freshness.roster} testId="professions-freshness" />}
        </div>
    );
}

function ProfessionRow({ profession }: { profession: RosterProfession }): JSX.Element {
    const [open, setOpen] = useState(false);
    const best = bestMember(profession);
    const bestSkill = best ? formatSkill(best.skill, best.maxSkill) : null;
    return (
        <li className="py-1.5">
            <Button type="button" variant="bare" fullWidth aria-expanded={open} onClick={() => setOpen((v) => !v)}
                className="min-h-11 rounded-sm text-left text-sm hover:opacity-80">
                <span className="flex w-full items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-medium text-foreground">{profession.name}</span>
                    <span className="shrink-0 text-xs text-muted">
                        {memberCount(profession.members.length)}
                        {bestSkill !== null && <> · best <span className="tabular-nums text-foreground">{bestSkill}</span></>}
                    </span>
                </span>
            </Button>
            {open && <MemberList name={profession.name} members={profession.members} />}
        </li>
    );
}

function MemberList({ name, members }: { name: string; members: readonly ProfessionMember[] }): JSX.Element {
    return (
        <ul aria-label={`${name} members`} className="mt-1 flex flex-col gap-1 pl-3">
            {sortMembers(members).map((m) => (
                <li key={professionMemberKey(m) ?? m.name} className="flex items-center justify-between gap-2 text-sm">
                    <OwnedCharacterLink name={m.name} characterId={m.characterId} className="min-w-0 truncate text-foreground" />
                    <span className="flex shrink-0 items-center gap-2">
                        <span className="tabular-nums text-foreground">{formatSkill(m.skill, m.maxSkill) ?? '—'}</span>
                        <span className="text-xs text-muted">{sourceLabel(m.source)}</span>
                    </span>
                </li>
            ))}
        </ul>
    );
}
