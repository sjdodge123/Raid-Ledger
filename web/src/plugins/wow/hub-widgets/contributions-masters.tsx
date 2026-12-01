/**
 * ROK-2148 — "Profession masters": one row per Mailworthy guild rule, the
 * "Guild Enchanter" label and the recipient (linked when it resolves to a
 * linked roster character; "not on roster" when it left the guild).
 */
import { CharacterOwnerName } from '../../../components/hub/character-owner-name';
import { useOwnerFor } from '../../../components/hub/character-owner-name.helpers';
import type { JSX } from 'react';
import type { GuildContributionsMaster, GuildContributionsTemplate } from '@raid-ledger/contract';
import { CardFootnote, QuietEmpty } from '../../../components/hub/card-bits';
import { CharacterLink } from '../../../components/hub/character-link';
import { ContributionsSection } from './contributions-section';
import { MASTERS_EMPTY, NOT_ON_ROSTER, formatDay } from './contributions.helpers';

function MasterRow({ master }: { master: GuildContributionsMaster }): JSX.Element {
    const ownerOf = useOwnerFor();
    return (
        <li data-testid="contributions-master-row" className="flex min-h-8 items-baseline justify-between gap-2 text-sm sm:min-h-7">
            <span className="text-xs text-muted">{master.title}</span>
            <span className="min-w-0 text-right">
                <CharacterOwnerName name={<CharacterLink name={master.recipientName} characterId={master.onRoster ? master.characterId : null} />} ownerDiscordName={ownerOf(master.characterId)} />
                {!master.onRoster && <span className="ml-1 text-xs text-dim">{NOT_ON_ROSTER}</span>}
            </span>
        </li>
    );
}

function TemplateLine({ template }: { template: GuildContributionsTemplate }): JSX.Element {
    const ownerOf = useOwnerFor();
    return (
        <CardFootnote testId="contributions-template">
            Guild template by{' '}
            <CharacterOwnerName name={<CharacterLink name={template.authorName} characterId={template.authorCharacterId} className="text-muted" />} ownerDiscordName={ownerOf(template.authorCharacterId)} />
            {' · '}revised {formatDay(template.rev)}
        </CardFootnote>
    );
}

interface MastersProps { template: GuildContributionsTemplate | null; masters: readonly GuildContributionsMaster[] }

export function ContributionsMasters({ template, masters }: MastersProps): JSX.Element {
    return (
        <ContributionsSection title="Profession masters" testId="contributions-masters">
            {template === null || masters.length === 0 ? (
                <QuietEmpty testId="contributions-masters-empty">{MASTERS_EMPTY}</QuietEmpty>
            ) : (
                <ul className="flex flex-col gap-1">
                    {masters.map((m) => <MasterRow key={m.professionSkillLineId} master={m} />)}
                </ul>
            )}
            {template !== null && <TemplateLine template={template} />}
        </ContributionsSection>
    );
}
