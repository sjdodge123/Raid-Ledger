/**
 * ROK-2410 — the "Streaming" card on /profile/integrations (anchor
 * `#streaming-links`), a sibling under the Integrations card with the same
 * shell. Not gated on the twitch plugin being active (spec OQ1 default):
 * only live detection switches off with the plugin.
 */
import { useEffect, type JSX } from 'react';
import { useLocation } from 'react-router-dom';
import { QueryErrorState } from '../../components/common/query-error-state';
import { StreamLinksForm } from './stream-links-form';
import { useStreamLinks } from './use-stream-links';

const CARD_ID = 'streaming-links';
const HEADING_ID = 'streaming-links-heading';

/**
 * ROK-2411: the Twitch verify landing ends `#streaming-links`, but the card
 * mounts after the browser's own hash scroll, so bring it into view once the
 * links have loaded (the form is the card's final height).
 */
function useScrollIntoViewOnHash(ready: boolean): void {
    const { hash } = useLocation();
    useEffect(() => {
        if (!ready || hash !== `#${CARD_ID}`) return;
        document.getElementById(CARD_ID)?.scrollIntoView({ block: 'start' });
    }, [ready, hash]);
}

function StreamLinksSkeleton(): JSX.Element {
    return (
        <div data-testid="stream-links-skeleton" className="space-y-4">
            <span role="status" className="sr-only">Loading streaming channels</span>
            {[0, 1, 2].map((i) => (
                <div key={i} aria-hidden="true" className="space-y-1.5">
                    <div className="h-4 w-16 rounded bg-panel animate-pulse" />
                    <div className="h-11 rounded-lg bg-panel animate-pulse" />
                </div>
            ))}
        </div>
    );
}

function StreamLinksBody(): JSX.Element {
    const query = useStreamLinks('me');
    useScrollIntoViewOnHash(query.isSuccess);
    if (query.isError) {
        return (
            <QueryErrorState title="Couldn't load your streaming channels" error={query.error}
                onRetry={() => query.refetch()} className="py-6" />
        );
    }
    if (query.isPending) return <StreamLinksSkeleton />;
    return <StreamLinksForm links={query.data.data} />;
}

export function StreamLinksCard(): JSX.Element {
    return (
        <section id={CARD_ID} aria-labelledby={HEADING_ID}
            className="bg-surface border border-edge-subtle rounded-xl p-6 scroll-mt-20">
            <h2 id={HEADING_ID} className="text-xl font-semibold text-foreground mb-1">Streaming</h2>
            <p className="text-sm text-muted mb-5">
                Add your channels so members can find your streams. Only signed-in members see them.
            </p>
            <StreamLinksBody />
        </section>
    );
}
