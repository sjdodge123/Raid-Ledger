/**
 * ROK-1836 — the Valheim server hub's Characters tab body (D1). Takes the
 * hub's Pelican server id; `charactersHubTab` in `register.ts` adapts it to
 * the ROK-1831 `HubTab` seam once that lands.
 */
import { useLocation, useNavigate } from 'react-router-dom';
import type { ValheimCharacterSummary } from '@raid-ledger/contract';
import { Button } from '../../../components/ui/button';
import { OwnerNamesContext } from '../../../components/hub/character-owner-name.helpers';
import { useValheimCharacterPages } from '../hooks/use-valheim-characters';
import { ValheimCharacterRow } from './valheim-character-row';
import { ValheimClaimBanner } from './valheim-claim-banner';
import {
    CLAIM_BANNER_COPY,
    CLAIM_FILTER_PARAM,
    withUnclaimedParam,
} from './valheim-claim-banner.helpers';
import { charactersTabHubPath } from './valheim-hub-paths';

function Quiet({ children, role }: { children: string; role?: 'alert' }) {
    return (
        <div className="py-12 text-center" role={role}>
            <p className="text-sm text-muted">{children}</p>
        </div>
    );
}

function TabHeading({ count }: { count: string | null }) {
    return (
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-edge pb-2">
            <h2
                id="valheim-characters-h"
                className="text-lg font-semibold text-foreground"
            >
                Characters{' '}
                {count !== null && (
                    <span className="text-sm font-medium text-muted">
                        {count}
                    </span>
                )}
            </h2>
            <span className="text-xs text-dim">
                Characters seen on this server by the Valheim Link mod
            </span>
        </div>
    );
}

function RowList({
    rows,
    hubPath,
    ownerDiscordNames,
}: {
    rows: ValheimCharacterSummary[];
    hubPath: string;
    ownerDiscordNames: Readonly<Record<string, string>> | undefined;
}) {
    if (rows.length === 0) return null;
    return (
        <OwnerNamesContext.Provider value={ownerDiscordNames}>
            <ul className="flex flex-col gap-2">
                {rows.map((c) => (
                    <ValheimCharacterRow
                        key={c.id}
                        character={c}
                        hubPath={hubPath}
                    />
                ))}
            </ul>
        </OwnerNamesContext.Provider>
    );
}

function LoadMore({
    pages,
}: {
    pages: ReturnType<typeof useValheimCharacterPages>;
}) {
    if (!pages.hasMore && !pages.moreFailed) return null;
    return (
        <div className="mt-3 flex flex-col items-center gap-2">
            {pages.moreFailed && (
                <p role="alert" className="text-sm text-muted">
                    Couldn't load more characters.
                </p>
            )}
            <Button
                variant="secondary"
                loading={pages.loadingMore}
                onClick={pages.loadMore}
            >
                Load more characters
            </Button>
        </div>
    );
}

function TabStates({ pages, unclaimedOnly }: { pages: ReturnType<typeof useValheimCharacterPages>; unclaimedOnly: boolean }) {
    if (pages.isError) {
        return <Quiet role="alert">Couldn't load characters. Try again in a moment.</Quiet>;
    }
    if (!pages.isSuccess || pages.rows.length > 0) return null;
    if (unclaimedOnly) return <Quiet>Every character here is claimed.</Quiet>;
    return (
        <Quiet>
            No characters yet. They appear after a player joins with the
            Valheim Link mod.
        </Quiet>
    );
}

function countLabel(pages: ReturnType<typeof useValheimCharacterPages>): string {
    if (pages.total !== null) return String(pages.total);
    return `${pages.rows.length}${pages.hasMore ? '+' : ''}`;
}

/** ROK-1933: the "Unclaimed only" toggle; the banner's Pick jumps here with it on. */
/**
 * The `?unclaimed=1` filter. The hash is passed through explicitly:
 * `setSearchParams` navigates to a bare `?…`, which drops `#characters` and
 * sends the hub (its tab lives in the hash) back to Overview (ROK-1933 B1).
 */
function useUnclaimedFilter(): [boolean, () => void] {
    const { search, hash } = useLocation();
    const navigate = useNavigate();
    const on = new URLSearchParams(search).get(CLAIM_FILTER_PARAM) === '1';
    const toggle = (): void => {
        navigate({ search: withUnclaimedParam(search, !on), hash }, { replace: true });
    };
    return [on, toggle];
}

function UnclaimedToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
    return (
        <div className="mb-3 flex">
            <Button variant={on ? 'primary' : 'secondary'} size="sm" aria-pressed={on} onClick={onToggle}>
                {CLAIM_BANNER_COPY.unclaimedFilter}
            </Button>
        </div>
    );
}

export function ValheimCharactersTab({
    serverId,
    showClaimBanner = true,
}: {
    serverId: number;
    /** ROK-1933: false for hub visitors — they never see the claim banner. */
    showClaimBanner?: boolean;
}) {
    const { pathname, search } = useLocation();
    const [unclaimedOnly, toggleUnclaimed] = useUnclaimedFilter();
    // ROK-1933: filtered server-side, so "Load more" pages stay full and correct.
    const query = useValheimCharacterPages(serverId, unclaimedOnly);
    const count = countLabel(query);
    return (
        <section
            aria-labelledby="valheim-characters-h"
            aria-busy={query.isPending}
        >
            <TabHeading count={query.isSuccess ? count : null} />
            {showClaimBanner && <ValheimClaimBanner serverId={serverId} />}
            {query.isSuccess && (unclaimedOnly || query.rows.length > 0) && <UnclaimedToggle on={unclaimedOnly} onToggle={toggleUnclaimed} />}
            <TabStates pages={query} unclaimedOnly={unclaimedOnly} />
            <RowList rows={query.rows} hubPath={charactersTabHubPath(pathname, search)} ownerDiscordNames={query.ownerDiscordNames} />
            <LoadMore pages={query} />
        </section>
    );
}
