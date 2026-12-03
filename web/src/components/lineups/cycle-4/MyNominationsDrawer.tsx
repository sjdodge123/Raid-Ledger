/**
 * The entire lineup's running nominations (ROK-1297 round 5h, relabel 5x).
 * Shows every nomination on the lineup — not just the viewer's — so
 * participants can see what the group has on the running list while scrolling
 * Common Ground. Opened by the "Nominations · N" button in the sticky
 * JourneyHero instead of scrolling the whole page to the bottom.
 *
 * ROK-2344 (UX audit D2): the shared overlays, split by viewport per §4.4 —
 * `Modal` at ≥1024px (`DESKTOP_MQ`), `BottomSheet` below — instead of a
 * hand-rolled drawer. The old right-side 480px panel at ≥768px has no shell in
 * the §3.1 inventory (§4.4: "that shell exists nowhere"), so desktop is the
 * centred `Modal`. Escape, ×, the backdrop (and a swipe on the sheet) close it.
 */
import type { JSX } from 'react';
import type { LineupEntryResponseDto } from '@raid-ledger/contract';
import { useRemoveNomination } from '../../../hooks/use-lineups';
import { useMediaQuery } from '../../../hooks/use-media-query';
import { DESKTOP_MQ } from '../../../lib/breakpoints';
import { Modal } from '../../ui/modal';
import { BottomSheet } from '../../ui/bottom-sheet';
import { NominationCard } from '../NominationCard';

export interface MyNominationsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  entries: readonly LineupEntryResponseDto[];
  lineupId: number;
  /**
   * ROK-1444 (Codex P3): group size for the co-op roster-fit flags. This
   * drawer IS the mobile nominations list (`ExistingNominations` is
   * `hidden md:block`), so without this the fit warning would never appear
   * on mobile at all.
   */
  participantCount?: number | undefined;
}

type DrawerBodyProps = Pick<
  MyNominationsDrawerProps,
  'entries' | 'lineupId' | 'participantCount'
>;

function DrawerBody({
  entries,
  lineupId,
  participantCount,
}: DrawerBodyProps): JSX.Element {
  const removeMutation = useRemoveNomination();
  if (entries.length === 0) {
    return (
      <div className="py-6 text-center text-sm text-muted">
        No nominations yet.
      </div>
    );
  }
  const handleRemove = (gameId: number): void => {
    removeMutation.mutate({ lineupId, gameId });
  };
  return (
    <div className="space-y-3">
      {entries.map((entry) => (
        <NominationCard
          key={entry.id}
          entry={entry}
          onRemove={handleRemove}
          participantCount={participantCount}
        />
      ))}
    </div>
  );
}

function countCopy(count: number): string {
  return count === 0
    ? 'No nominations yet'
    : `${count} game${count === 1 ? '' : 's'} on the running list`;
}

export function MyNominationsDrawer(
  props: MyNominationsDrawerProps,
): JSX.Element {
  const { isOpen, onClose, entries, lineupId, participantCount } = props;
  const isDesktop = useMediaQuery(DESKTOP_MQ);
  // A closed BottomSheet stays mounted (off-screen); render the list only while
  // open, as before, so it never duplicates the inline desktop list.
  const content = isOpen ? (
    <div data-testid="my-nominations-drawer">
      <p className="mb-3 text-xs text-muted">{countCopy(entries.length)}</p>
      <DrawerBody
        entries={entries}
        lineupId={lineupId}
        participantCount={participantCount}
      />
    </div>
  ) : null;
  if (isDesktop) {
    return (
      <Modal isOpen={isOpen} onClose={onClose} title="Nominations" maxWidth="max-w-lg">
        {content}
      </Modal>
    );
  }
  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} title="Nominations" maxHeight="85vh">
      {content}
    </BottomSheet>
  );
}
