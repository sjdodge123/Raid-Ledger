/**
 * Banner for active standalone scheduling polls on the events page (ROK-977).
 * Shows links to polls the user can participate in. A reschedule poll is named
 * after its event, and a hub's poll carries the hub's name (ROK-2465).
 */
import type { JSX } from 'react';
import { Link } from 'react-router-dom';
import type { ActiveStandalonePollDto } from '@raid-ledger/contract';
import { useActiveStandalonePolls } from '../../hooks/use-standalone-poll';
import { coverSrcSetProps } from '../../lib/igdb-image';
import { StatusChip } from '../ui/status-chip';

function PollLink({ poll }: { poll: ActiveStandalonePollDto }): JSX.Element {
  return (
    <Link
      to={`/community-lineup/${poll.lineupId}/schedule/${poll.matchId}`}
      className="inline-flex max-w-full flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-surface hover:bg-overlay transition-colors text-sm"
    >
      {/* Cover and name wrap as one, so a long name never leaves the cover alone on a line. */}
      <span className="inline-flex min-w-0 max-w-full items-center gap-2">
        {poll.gameCoverUrl && (
          <img src={poll.gameCoverUrl} alt={poll.gameName} className="w-5 h-5 shrink-0 rounded object-cover"
            width={20} height={20} loading="lazy" decoding="async"
            {...coverSrcSetProps(poll.gameCoverUrl, '20px')} />
        )}
        <span className="min-w-0 truncate text-foreground font-medium">
          {poll.linkedEvent ? `Reschedule: ${poll.linkedEvent.title}` : poll.gameName}
        </span>
      </span>
      {poll.hub && (
        <StatusChip tone="neutral" title={`Hub: ${poll.hub.name}`} className="min-w-0 max-w-full">
          <span className="truncate">{poll.hub.name}</span>
        </StatusChip>
      )}
      <span className="text-muted text-xs">
        {poll.slotCount} {poll.slotCount === 1 ? 'slot' : 'slots'}
      </span>
      <span className="text-cyan-400 text-xs font-medium">Vote →</span>
    </Link>
  );
}

/** Banner shown on the events page when standalone scheduling polls are active. */
export function StandalonePollBanner(): JSX.Element | null {
  const { data: polls, isLoading } = useActiveStandalonePolls();

  if (isLoading || !polls || polls.length === 0) return null;

  return (
    <div
      data-testid="standalone-poll-banner"
      className="mx-4 mb-4 p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/30"
    >
      <p className="text-sm font-medium text-cyan-300 mb-2">
        Active scheduling polls
      </p>
      <div className="flex flex-wrap gap-2">
        {polls.map((poll) => (
          <PollLink key={poll.matchId} poll={poll} />
        ))}
      </div>
    </div>
  );
}
