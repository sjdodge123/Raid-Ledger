/**
 * TiebreakerPromptModal (ROK-938).
 * Shown to operator when tied games are detected.
 * Offers bracket/veto mode selection or dismiss.
 *
 * ROK-2344 (UX audit D2): drawn by the shared `Modal` (portal, focus trap,
 * Escape layer, ref-counted scroll lock, focus returned on close) instead of
 * a hand-rolled overlay. It stays a centred dialog on a phone: a three-way
 * choice is a question, not a panel (§4.4, same reasoning as `ConfirmDialog`).
 * Escape / × / the backdrop close it locally — the parent's `onClose`, which is
 * what Dismiss calls on success — and do nothing while a request is in flight.
 */
import type { JSX } from 'react';
import type { TiebreakerDetailDto } from '@raid-ledger/contract';
import { useStartTiebreaker, useDismissTiebreaker } from '../../../hooks/use-tiebreaker';
import { Modal } from '../../ui/modal';
import { Button } from '../../ui/button';

interface Props {
    lineupId: number;
    /** Lineup title used in heading context (ROK-1063). */
    lineupTitle?: string;
    tiebreaker: TiebreakerDetailDto | null;
    onClose: () => void;
}

/** Game thumbnail in the tied games list. */
function TiedGameItem({ name }: { name: string }): JSX.Element {
    return (
        <div className="flex items-center gap-2 px-3 py-1.5 bg-panel rounded-lg text-sm">
            <span className="text-foreground">{name}</span>
        </div>
    );
}

export function TiebreakerPromptModal({ lineupId, lineupTitle, tiebreaker, onClose }: Props): JSX.Element {
    const startMutation = useStartTiebreaker();
    const dismissMutation = useDismissTiebreaker();

    const tiedGames = tiebreaker?.matchups?.map((m) => m.gameA.gameName) ?? [];
    const heading = lineupTitle ? `Games tied in ${lineupTitle}` : 'Games are tied!';

    function handleStart(mode: 'bracket' | 'veto') {
        startMutation.mutate(
            { lineupId, mode, roundDurationHours: 24 },
            { onSuccess: onClose },
        );
    }

    function handleDismiss() {
        dismissMutation.mutate(lineupId, { onSuccess: onClose });
    }

    const busy = startMutation.isPending || dismissMutation.isPending;

    return (
        <Modal isOpen onClose={onClose} title={heading} closeDisabled={busy}>
            <div data-testid="tiebreaker-prompt-modal">
                <p className="text-sm text-muted mb-4">
                    Multiple games have the same number of votes. Choose a tiebreaker mode to resolve the tie.
                </p>

                {tiedGames.length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-4">
                        {tiedGames.map((name) => (
                            <TiedGameItem key={name} name={name} />
                        ))}
                    </div>
                )}

                <div className="flex flex-col gap-3">
                    <Button fullWidth onClick={() => handleStart('bracket')} disabled={startMutation.isPending}>
                        Bracket Tournament
                    </Button>
                    <Button variant="warning-soft" fullWidth onClick={() => handleStart('veto')} disabled={startMutation.isPending}>
                        Veto Elimination
                    </Button>
                    <Button variant="ghost" fullWidth onClick={handleDismiss} disabled={dismissMutation.isPending}>
                        Dismiss &mdash; proceed without tiebreaker
                    </Button>
                </div>
            </div>
        </Modal>
    );
}
