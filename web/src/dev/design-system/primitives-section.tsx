/**
 * Primitive inventory for /dev/design-system (ROK-1539) — the flat pieces:
 * badges, chips (toggle + removable), buttons, inputs, empty and loading states. Overlays and
 * containers live in `overlays-section.tsx` so both files stay small.
 *
 * Every example mounts the REAL component from `web/src/components/ui` (or
 * reproduces the exact class string where the real one is position-fixed).
 * If an example here stops matching production, production changed and this
 * page is the early warning.
 */
import { useState, type JSX } from 'react';
import { Button } from '../../components/ui/button';
import { LoadingSpinner } from '../../components/ui/loading-spinner';
import { NewBadge } from '../../components/ui/new-badge';
import { RoleBadge } from '../../components/ui/role-badge';
import { StatusChip } from '../../components/ui/status-chip';
import { FilterChip } from '../../components/ui/filter-chip';
import { RemovableChip } from '../../components/ui/removable-chip';
import { FILTER_CHIP_BASE } from '../../components/ui/filter-chip-classes';
import { ModalSearchInput, ModalEmptyState } from '../../components/ui/modal-helpers';
import { LineupEmptyState } from '../../components/lineups/LineupEmptyState';
import { NotFoundState } from '../../components/common/not-found-state';
import { Section, StateFrame, StateGrid } from './design-system-bits';
import { TabRowDemo } from './tab-row-demo';
import { RowCapDemo } from './row-cap-demo';
import { NotificationMatrixDemo } from './notification-matrix-demo';
import { HubRowBitsDemo } from './hub-row-bits-demo';
import { ForumBylineDemo } from './forum-byline-demo';
import { ForumSignupLineDemo } from './forum-signup-line-demo';
import { EventDiscussionDemo } from './event-discussion-demo';
import { SubjectDiscussionDemo } from './subject-discussion-demo';
import { CharacterHeaderDemo } from './character-header-demo';
import { IconButtonDemo } from './icon-button-demo';
import { InlineUnlinkDemo } from './inline-unlink-demo';

const DEMO_PICKS = [{ name: 'Deadmines', levels: 'Lv17-26' }, { name: 'Shadowfang Keep', levels: 'Lv22-30' }];

function BadgeStates(): JSX.Element {
    return (
        <>
            <StateFrame label="Badges — default">
                <RoleBadge role="admin" />
                <RoleBadge role="operator" />
                <NewBadge visible />
            </StateFrame>
            <StateFrame label="Badges — empty" note="RoleBadge renders nothing for member; NewBadge nothing when visible={false}.">
                <RoleBadge role="member" />
                <NewBadge visible={false} />
                <span className="text-xs text-dim">(both render null)</span>
            </StateFrame>
            <StateFrame label="Count badge" note="filter-panel.tsx::FilterBadge — never rendered at zero.">
                <span className="relative inline-flex px-3 py-2 text-sm text-muted border border-edge rounded-lg">
                    Trigger
                    <span className="absolute -top-1 -right-1 flex items-center justify-center w-5 h-5 text-xs font-bold text-white bg-success rounded-full">7</span>
                </span>
            </StateFrame>
        </>
    );
}

/** The real `RemovableChip` (§4.3, components/ui/removable-chip.tsx — promoted by ROK-2027): a span pill whose only control is the 44px Remove button. */
function RemovableChipDemo(): JSX.Element {
    const [picks, setPicks] = useState(DEMO_PICKS);
    return (
        <StateFrame label="Removable chip — selection" note="RemovableChip: success tokens; no aria-pressed; the flush Remove button is the only control. Remove both to see Reset.">
            {picks.map((pick) => (
                <RemovableChip key={pick.name} label={pick.name} detail={pick.levels} removeLabel={`Remove ${pick.name}`}
                    onRemove={() => setPicks((p) => p.filter((x) => x.name !== pick.name))} />
            ))}
            {picks.length === 0 && <Button variant="secondary" size="sm" onClick={() => setPicks(DEMO_PICKS)}>Reset</Button>}
        </StateFrame>
    );
}

/** The real `FilterChip` (§4.3, components/ui/filter-chip.tsx — promoted by ROK-1943), live toggles. */
function FilterChipDemo(): JSX.Element {
    const [four, setFour] = useState(false);
    const [three, setThree] = useState(true);
    return (
        <StateFrame label="Filter chip — off / on" note="FilterChip: aria-pressed on a <button type='button'>; 44px target; ON label text-amber-400. Click to toggle.">
            <FilterChip label="4 players" pressed={four} onPressedChange={setFour} />
            <FilterChip label="3 players" pressed={three} onPressedChange={setThree} />
        </StateFrame>
    );
}

function ChipStates(): JSX.Element {
    return (
        <>
            <FilterChipDemo />
            <StateFrame label="Filter chip — disabled">
                <FilterChip label="2 own" pressed={false} onPressedChange={() => undefined} disabled />
            </StateFrame>
            <StateFrame label="Filter chip — hover" note="Hover the live chips above; hover is a token swap, not a shadow.">
                <span className={`${FILTER_CHIP_BASE} bg-overlay border border-edge text-secondary`}>hover fill = bg-overlay</span>
            </StateFrame>
            <RemovableChipDemo />
        </>
    );
}

/** Read-only §4.21 status chip — the four tones (ROK-1776). */
function StatusChipStates(): JSX.Element {
    return (
        <StateFrame label="Status chip — read-only tones" note="StatusChip (§4.21): title required; event page adds 'checked N min ago'.">
            <StatusChip tone="success" title="Valheim Main: Online">Server online</StatusChip>
            <StatusChip tone="warning" title="Valheim Main: Starting">Server starting</StatusChip>
            <StatusChip tone="neutral" size="md" title="Server hub">Server · md</StatusChip>
            <StatusChip tone="danger" title="Alpha: Online, Beta: Offline">1 of 2 servers offline</StatusChip>
            <StatusChip tone="neutral" title="Valheim Main: Unknown">Server status unknown</StatusChip>
            <StatusChip tone="neutral" title="Category label">Category label</StatusChip>
            <span className="inline-block max-w-[12rem]"><StatusChip tone="neutral" title="wrap" wrap>Inactive — linked to Ayla after the grant · wrap</StatusChip></span>
        </StateFrame>
    );
}

const BTN_PRIMARY = 'px-3 py-2 rounded-lg text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-500 transition-colors';
const BTN_SECONDARY = 'px-3 py-2 rounded-lg text-sm font-medium bg-panel border border-edge text-secondary hover:bg-overlay transition-colors';
const BTN_DANGER = 'px-3 py-2 rounded-lg text-sm font-medium bg-red-600/20 border border-red-500/40 text-red-300 hover:bg-red-600/30 transition-colors';

function ButtonStates(): JSX.Element {
    return (
        <>
            <StateFrame label="Buttons — default" note="Global CSS scales :active to 0.97; do not add your own press state.">
                <button type="button" className={BTN_PRIMARY}>Primary</button>
                <button type="button" className={BTN_SECONDARY}>Secondary</button>
                <button type="button" className={BTN_DANGER}>Destructive</button>
            </StateFrame>
            <StateFrame label="Buttons — disabled">
                <button type="button" disabled className={`${BTN_PRIMARY} disabled:opacity-50`}>Primary</button>
                <button type="button" disabled className={`${BTN_SECONDARY} disabled:opacity-50`}>Secondary</button>
            </StateFrame>
            <StateFrame label="Buttons — loading" note="Keep the label; swap the icon. Never collapse the button's width.">
                <button type="button" disabled className={`${BTN_PRIMARY} disabled:opacity-70 inline-flex items-center gap-2`}>
                    <span className="w-3 h-3 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                    Saving…
                </button>
            </StateFrame>
        </>
    );
}

const INPUT_CLS = 'min-h-[44px] bg-panel border border-edge rounded-md px-3 py-2 text-base text-foreground placeholder:text-dim w-full focus:outline-none focus:ring-2 focus:ring-emerald-500/50';

function InputStates(): JSX.Element {
    return (
        <>
            <StateFrame label="Text input — default / disabled" note="text-base is deliberate: 16px stops iOS Safari zooming on focus.">
                <input className={INPUT_CLS} placeholder="Search games…" readOnly />
                <input className={`${INPUT_CLS} opacity-50`} placeholder="Disabled" disabled />
            </StateFrame>
            <StateFrame label="Slider + checkbox" note="Numeric readout is font-mono; label is font-medium; 44px row.">
                <label className="flex items-center gap-3 text-base text-foreground min-h-[44px] w-full">
                    <span className="whitespace-nowrap font-medium">Min owners</span>
                    <input type="range" min={0} max={15} defaultValue={4} className="flex-1 h-11 accent-emerald-500" />
                    <span className="text-sm font-mono w-6 text-right text-foreground">4</span>
                </label>
                <label className="flex items-center gap-2 text-base text-foreground min-h-[44px]">
                    <input type="checkbox" defaultChecked className="w-5 h-5 accent-emerald-500" />
                    <span className="font-medium">Co-op for our group size</span>
                </label>
            </StateFrame>
            <StateFrame label="ModalSearchInput" note="Delegates to SearchInput (ROK-1647) — new code uses SearchInput directly.">
                <ModalSearchInput label="Search games" value="" onChange={() => undefined} />
            </StateFrame>
        </>
    );
}

function EmptyAndLoading(): JSX.Element {
    return (
        <>
            <StateFrame label="Empty — page/section">
                <div className="w-full"><LineupEmptyState /></div>
            </StateFrame>
            <StateFrame label="Empty — inside a modal">
                <div className="w-full"><ModalEmptyState /></div>
            </StateFrame>
            <StateFrame label="Not found — page (title + action)" note="NotFoundState, as the catch-all route renders it (ROK-2319).">
                <div className="w-full"><NotFoundState testId="ds-not-found-page" title="Page not found" message="We couldn't find that page. The link may be old or mistyped." action={{ to: '/', label: 'Go home' }} /></div>
            </StateFrame>
            <StateFrame label="Not found — message only" note="The hub's NotFoundNotice shape: no title, no action.">
                <div className="w-full"><NotFoundState testId="ds-not-found-message" message="This hub doesn't exist or you don't have access to it." /></div>
            </StateFrame>
            <StateFrame label="Loading — route Suspense fallback">
                <div className="w-full"><LoadingSpinner /></div>
            </StateFrame>
        </>
    );
}

/** Flat primitives in default / hover / disabled / loading / empty states. */
export function PrimitivesSection(): JSX.Element {
    return (
        <Section
            id="primitives"
            title="Primitives — badges, chips, buttons, inputs, states"
            blurb="The flat pieces, each in the states it actually ships in. Mock data only; nothing here calls the API."
        >
            <StateGrid>
                <BadgeStates />
                <ChipStates />
                <StatusChipStates />
                <ButtonStates />
                <IconButtonDemo />
                <InlineUnlinkDemo />
                <InputStates />
                <EmptyAndLoading />
                <TabRowDemo />
                <RowCapDemo />
                <NotificationMatrixDemo />
                <HubRowBitsDemo />
                <ForumBylineDemo />
                <ForumSignupLineDemo />
                <EventDiscussionDemo />
                <SubjectDiscussionDemo />
                <CharacterHeaderDemo />
            </StateGrid>
        </Section>
    );
}
