import { Link } from 'react-router-dom';
import type { CharacterDto, CharacterProfessionsDto } from '@raid-ledger/contract';
import { PluginSlot } from '../../plugins';
import { CharacterPortraitFallback } from '../../plugins/character-portrait';

const FACTION_STYLES: Record<string, string> = {
    alliance: 'bg-blue-500/20 text-blue-400 border-blue-500/30',
    horde: 'bg-red-500/20 text-red-400 border-red-500/30',
};

const ROLE_COLORS: Record<string, string> = {
    tank: 'bg-blue-600',
    healer: 'bg-emerald-600',
    dps: 'bg-red-600',
};

interface CharacterCardCompactProps {
    /** Full CharacterDto — preferred. */
    character?: CharacterDto;
    /** Flat props (legacy). If `character` is provided these are ignored. */
    id?: string;
    name?: string;
    avatarUrl?: string | null;
    faction?: string | null | undefined;
    level?: number | null | undefined;
    race?: string | null | undefined;
    className?: string | null;
    spec?: string | null;
    role?: string | null;
    itemLevel?: number | null;
    isMain?: boolean;
    /** ROK-1130: profession data threaded into the meta row. */
    professions?: CharacterProfessionsDto | null | undefined;
    /** Visual size variant: 'default' for standard, 'sm' for compact/onboarding. */
    size?: 'default' | 'sm';
    /** ROK-1761: the character's own game / variant / ruleset for a flat-props card (event attendees), so a plugin's portrait fallback can claim it. Portrait only — except `portraitGameId`, which also gates the class icon (ROK-2407). */
    portraitGameId?: number | null | undefined;
    portraitGameVariant?: string | null | undefined;
    portraitRuleset?: string | null | undefined;
}

/**
 * Shared read-only character card used in event attendees, public profiles,
 * and onboarding. Handles mobile responsively with truncation and ellipsis.
 *
 * ROK-445: Extracted as the single source of truth for read-only character
 * card rendering. Replaces CharacterCardCompact, PublicCharacterCard, and
 * MiniCharacterCard to prevent visual drift.
 */
interface ResolvedChar {
    charId: string; charName: string; avatarUrl?: string | null | undefined; faction?: string | null | undefined;
    level?: number | null | undefined; race?: string | null | undefined; charClass?: string | null | undefined;
    spec?: string | null | undefined; role?: string | null | undefined; itemLevel?: number | null | undefined;
    /** ROK-1747: DTO-only (flat-props callers carry no gender) — feeds the plugin's race portrait. */
    gender: string | null;
    isMain?: boolean | undefined; gameVariant: string | null; ruleset: string | null; gameId: number | null;
    portraitGameId: number | null; portraitGameVariant: string | null; portraitRuleset: string | null;
    professions?: CharacterProfessionsDto | null | undefined;
}

function resolveCharProps(props: CharacterCardCompactProps): ResolvedChar {
    const { character: c } = props;
    return {
        charId: c?.id ?? props.id ?? '', charName: c?.name ?? props.name ?? '',
        avatarUrl: c?.avatarUrl ?? props.avatarUrl, faction: c?.faction ?? props.faction,
        level: c?.level ?? props.level, race: c?.race ?? props.race,
        charClass: c?.class ?? props.className, spec: c?.spec ?? props.spec,
        role: c?.effectiveRole ?? props.role, itemLevel: c?.itemLevel ?? props.itemLevel,
        isMain: c?.isMain ?? props.isMain, gender: c?.gender ?? null,
        gameVariant: c?.gameVariant ?? null, ruleset: c?.ruleset ?? null, gameId: c?.gameId ?? null,
        portraitGameId: c?.gameId ?? props.portraitGameId ?? null,
        portraitGameVariant: c?.gameVariant ?? props.portraitGameVariant ?? null,
        portraitRuleset: c?.ruleset ?? props.portraitRuleset ?? null,
        professions: c?.professions ?? props.professions ?? null,
    };
}

function CharacterAvatar({ avatarUrl, charName, size }: { avatarUrl?: string | null | undefined; charName: string; size: string }) {
    if (avatarUrl) {
        return <img src={avatarUrl} alt={charName} className={`${size} rounded-full bg-overlay flex-shrink-0`} onError={(e) => { e.currentTarget.style.display = 'none'; }} />;
    }
    return <div className={`${size} rounded-full bg-overlay flex items-center justify-center text-muted flex-shrink-0`}>👤</div>;
}

function NameRow({ charName, isMain, faction, gameVariant, ruleset, gameId, textSize }: {
    charName: string; isMain?: boolean | undefined; faction?: string | null | undefined;
    gameVariant: string | null; ruleset: string | null; gameId: number | null; textSize: string;
}) {
    return (
        <div className="flex items-center gap-2 flex-wrap">
            <span className={`font-medium text-foreground truncate max-w-[180px] sm:max-w-none ${textSize}`}>{charName}</span>
            {isMain && <span className="text-yellow-400 text-xs font-semibold inline-flex items-center gap-0.5 flex-shrink-0">⭐ Main</span>}
            {faction && <span className={`px-1.5 py-0.5 rounded text-xs font-medium border flex-shrink-0 ${FACTION_STYLES[faction] ?? 'bg-faint text-muted'}`}>{faction.charAt(0).toUpperCase() + faction.slice(1)}</span>}
            <PluginSlot name="character-card:badges" context={{ gameVariant, ruleset, gameId }} />
        </div>
    );
}

function MetadataRow({ level, race, charClass, spec, role, itemLevel, professions, gameId, textSize }: {
    level?: number | null | undefined; race?: string | null | undefined; charClass?: string | null | undefined;
    /** ROK-2407: the character's game, so the class-icon slot renders only for a WoW game. */
    gameId: number | null;
    spec?: string | null | undefined; role?: string | null | undefined; itemLevel?: number | null | undefined;
    professions?: CharacterProfessionsDto | null | undefined; textSize: string;
}) {
    return (
        <div className={`flex items-center gap-1.5 ${textSize} text-muted flex-wrap`}>
            {level != null && level > 0 && <><span className="text-amber-400">Lv.{level}</span><span>•</span></>}
            {race && <span className="truncate max-w-[100px] sm:max-w-none">{race}</span>}
            {race && charClass && <span>•</span>}
            {charClass && (
                <span className="inline-flex items-center gap-1 truncate max-w-[120px] sm:max-w-none">
                    <PluginSlot name="character-card:class-icon" context={{ characterClass: charClass, iconClassName: 'w-4 h-4 rounded-sm flex-shrink-0', gameId }} />
                    {charClass}
                </span>
            )}
            {spec && <span className="truncate max-w-[80px] sm:max-w-none">• {spec}</span>}
            {role && <span className={`px-1.5 py-0.5 rounded text-xs text-foreground flex-shrink-0 ${ROLE_COLORS[role] ?? 'bg-faint'}`}>{role.toUpperCase()}</span>}
            {itemLevel != null && itemLevel > 0 && <><span>•</span><span className="text-item-level whitespace-nowrap">{itemLevel} iLvl</span></>}
            <PluginSlot name="character-card:professions" context={{ professions: professions ?? null, separator: '•' }} />
        </div>
    );
}

export function CharacterCardCompact(props: CharacterCardCompactProps) {
    const { size = 'default' } = props;
    const c = resolveCharProps(props);
    const isSm = size === 'sm';

    return (
        <Link to={`/characters/${c.charId}`}
            className={`bg-panel border border-edge rounded-lg ${isSm ? 'p-3' : 'p-4'} flex items-center gap-3 min-w-0 hover:opacity-80 transition-opacity`}>
            <CharacterPortraitFallback size={isSm ? 'sm' : 'md'} character={{ name: c.charName, avatarUrl: c.avatarUrl, race: c.race, gender: c.gender, class: c.charClass, gameVariant: c.portraitGameVariant, ruleset: c.portraitRuleset, gameId: c.portraitGameId }}>
                <CharacterAvatar avatarUrl={c.avatarUrl} charName={c.charName} size={isSm ? 'w-8 h-8' : 'w-10 h-10'} />
            </CharacterPortraitFallback>
            <div className="min-w-0 overflow-hidden">
                <NameRow charName={c.charName} isMain={c.isMain} faction={c.faction} gameVariant={c.gameVariant} ruleset={c.ruleset} gameId={c.gameId} textSize={isSm ? 'text-sm' : ''} />
                <MetadataRow level={c.level} race={c.race} charClass={c.charClass} spec={c.spec} role={c.role} itemLevel={c.itemLevel} professions={c.professions} gameId={c.portraitGameId} textSize={isSm ? 'text-xs' : 'text-sm'} />
            </div>
        </Link>
    );
}
