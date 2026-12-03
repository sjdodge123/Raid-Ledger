/**
 * TiebreakerPromptModal (ROK-938).
 * Shown to operator when tied games are detected.
 * Offers bracket/veto mode selection or dismiss.
 *
 * ROK-2344 (UX audit D2): drawn by the shared `Modal` (portal, focus trap,
 * Escape layer, ref-counted scroll lock, focus returned on close) instead of
 * a hand-rolled overlay. It stays a centred dialog on a phone: a three-way
 * choice is a question, not a panel (§4.4, same reasoning as `ConfirmDialog`).
 * It keeps its old semantics: it was never dismissible, so `closeDisabled` is
 * permanent — Escape and the backdrop do nothing and × is disabled; the only
 * ways out are a mode choice or Dismiss (Lead ruling 2026-12-03, reversible).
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

/** Start (bracket / veto) and Dismiss; each closes the prompt once the server agrees. */
function useTiebreakerActions(lineupId: number, onClose: () => void) {
    const startMutation = useStartTiebreaker();
    const dismissMutation = useDismissTiebreaker();
    return {
        start: (mode: 'bracket' | 'veto') => startMutation.mutate({ lineupId, mode, roundDurationHours: 24 }, { onSuccess: onClose }),
        dismiss: () => dismissMutation.mutate(lineupId, { onSuccess: onClose }),
        starting: startMutation.isPending,
        dismissing: dismissMutation.isPending,
    };
}

/** The three ways out: two tiebreaker modes or Dismiss. */
function TiebreakerChoices({ actions }: { actions: ReturnType<typeof useTiebreakerActions> }): JSX.Element {
    return (
        <div className="flex flex-col gap-3">
            <Button fullWidth onClick={() => actions.start('bracket')} disabled={actions.starting}>
                Bracket Tournament
            </Button>
            <Button variant="warning-soft" fullWidth onClick={() => actions.start('veto')} disabled={actions.starting}>
                Veto Elimination
            </Button>
            <Button variant="ghost" fullWidth onClick={actions.dismiss} disabled={actions.dismissing}>
                Dismiss &mdash; proceed without tiebreaker
            </Button>
        </div>
    );
}

export function TiebreakerPromptModal({ lineupId, lineupTitle, tiebreaker, onClose }: Props): JSX.Element {
    const actions = useTiebreakerActions(lineupId, onClose);
    const tiedGames = tiebreaker?.matchups?.map((m) => m.gameA.gameName) ?? [];
    const heading = lineupTitle ? `Games tied in ${lineupTitle}` : 'Games are tied!';
    return (
        <Modal isOpen onClose={onClose} title={heading} closeDisabled>
            <div data-testid="tiebreaker-prompt-modal">
                <p className="text-sm text-muted mb-4">
                    Multiple games have the same number of votes. Choose a tiebreaker mode to resolve the tie.
                </p>
                {tiedGames.length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-4">
                        {tiedGames.map((name) => <TiedGameItem key={name} name={name} />)}
                    </div>
                )}
                <TiebreakerChoices actions={actions} />
            </div>
        </Modal>
    );
}
