/**
 * React Query hooks for Community Lineup features (ROK-934).
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { invalidateSubjectDiscussion } from './subject-discussion-key';
import { VIEWER_INDEPENDENT_META } from './viewer-private-caches';
import type {
  LineupDetailResponseDto,
  LineupParticipantsResponseDto,
  LineupBannerResponseDto,
  LineupSummaryResponseDto,
  CommonGroundResponseDto,
  NominateGameDto,
  AbortLineupDto,
  PublicLineupResponseDto,
} from '@raid-ledger/contract';
import type { CommonGroundParams } from '../lib/api-client';
import {
  getActiveLineups,
  getCommonGround,
  nominateGame,
  getLineupBanner,
  getLineupById,
  getLineupParticipants,
  removeNomination,
  createLineup,
  transitionLineupStatus,
  toggleVote,
  setStar,
  updateLineupMetadata,
  addLineupInvitees,
  removeLineupInvitee,
  abortLineup,
  togglePublicShare,
  getPublicLineup,
} from '../lib/api-client';
import type {
  CreateLineupParams,
  UpdateLineupMetadataParams,
} from '../lib/api/lineups-api';

/** Query key for the active lineup. */
const ACTIVE_LINEUP_KEY = ['lineups', 'active'] as const;
/** Query key for the banner. */
const BANNER_KEY = ['lineups', 'banner'] as const;
/** Query key prefix for lineup detail queries. */
export const DETAIL_KEY = ['lineups', 'detail'] as const;
/** Query key prefix for common ground queries. */
const COMMON_GROUND_KEY = ['common-ground'] as const;
/** Shared prefix for all lineup query invalidation. */
export const LINEUPS_PREFIX = ['lineups'] as const;

/**
 * Hook for fetching every currently active lineup (ROK-1065).
 * Returns an array ordered newest-first. Was singular pre-ROK-1065.
 */
export function useActiveLineups() {
  return useQuery<LineupSummaryResponseDto[]>({
    queryKey: [...ACTIVE_LINEUP_KEY],
    queryFn: getActiveLineups,
    staleTime: 30_000,
    retry: false,
  });
}

/** Hook for fetching Common Ground games with filters. */
export function useCommonGround(
  params: CommonGroundParams,
  enabled = true,
) {
  return useQuery<CommonGroundResponseDto>({
    queryKey: [...COMMON_GROUND_KEY, params],
    queryFn: () => getCommonGround(params),
    staleTime: 5 * 60 * 1000,
    enabled,
  });
}

/** ROK-2272 S9: nominating / voting grants (withdrawing revokes) reply on the lineup Discussion card. */
function invalidateLineupDiscussion(qc: ReturnType<typeof useQueryClient>, lineupId: number): void {
  invalidateSubjectDiscussion(qc, { kind: 'lineup', id: lineupId });
}

/**
 * ROK-2384: a vote, star or nomination answers with the full lineup detail, so
 * write it into the detail cache and refresh every other lineup query instead
 * of refetching the detail the server just returned.
 */
function applyLineupDetail(
  qc: ReturnType<typeof useQueryClient>,
  lineupId: number,
  res: LineupDetailResponseDto,
): void {
  qc.setQueryData([...DETAIL_KEY, lineupId], res);
  void qc.invalidateQueries({
    queryKey: [...LINEUPS_PREFIX],
    predicate: (q) => !(q.queryKey[1] === DETAIL_KEY[1] && q.queryKey[2] === lineupId),
  });
}

/** Hook for nominating a game into a lineup. */
export function useNominateGame() {
  const queryClient = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    { lineupId: number; body: NominateGameDto }
  >({
    mutationFn: ({ lineupId, body }) => nominateGame(lineupId, body),
    onSuccess: (res, { lineupId }) => {
      applyLineupDetail(queryClient, lineupId, res);
      void queryClient.invalidateQueries({ queryKey: [...COMMON_GROUND_KEY] });
      invalidateLineupDiscussion(queryClient, lineupId);
    },
  });
}

/**
 * sessionStorage key a smoke spec sets to pin the banner to its lineup. Must
 * equal `BANNER_SCOPE_KEY` in scripts/smoke/api-helpers.ts — no import links
 * the two; use-lineups.test.ts pins that they match.
 */
const SMOKE_BANNER_SCOPE_KEY = 'rl:smoke-banner-lineup';

/**
 * Read the smoke-test banner scope. Not gated on demo mode here: the API
 * ignores the param outside DEMO_MODE, and the client demo-mode flag races
 * under smoke load (see LineupBanner).
 */
function readSmokeBannerScope(): number | undefined {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(SMOKE_BANNER_SCOPE_KEY);
  } catch {
    raw = null;
  }
  if (raw === null || !/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n > 0 ? n : undefined;
}

/** Hook for fetching the lightweight lineup banner. */
export function useLineupBanner() {
  const scope = readSmokeBannerScope();
  return useQuery<LineupBannerResponseDto | null>({
    queryKey: [...BANNER_KEY, scope ?? null],
    queryFn: () => getLineupBanner(scope),
    staleTime: 120_000,
    retry: false,
  });
}

/** Hook for fetching full lineup detail by ID. */
export function useLineupDetail(id: number | undefined) {
  return useQuery<LineupDetailResponseDto>({
    queryKey: [...DETAIL_KEY, id],
    queryFn: () => getLineupById(id!),
    enabled: !!id,
    staleTime: 30_000,
  });
}

/** Query key prefix for participant roster queries (ROK-1346). */
export const PARTICIPANTS_KEY = ['lineups', 'participants'] as const;

/**
 * Hook for fetching a lineup's participant roster (ROK-1346).
 *
 * Enabled on the detail page so the hero button always has the count + avatar
 * stack up front; the modal reuses the same cached query. Invalidated by the
 * existing `LINEUPS_PREFIX` cascade on nominate/vote/invitee mutations.
 *
 * ROK-1557: pass `matchId` on a scheduling poll so the roster answers the
 * poll rather than the nomination phase. The match roster is cached under its
 * own key, and `staleTime` matches `useSchedulePoll` (15s) so the two views of
 * the same poll never drift by more than one refresh window.
 *
 * @param id Lineup id — the query is disabled while undefined.
 * @param matchId Optional scheduling-poll match id.
 */
export function useLineupParticipants(id: number | undefined, matchId?: number) {
  return useQuery<LineupParticipantsResponseDto>({
    queryKey: [...PARTICIPANTS_KEY, id, matchId ?? null],
    queryFn: () => getLineupParticipants(id!, matchId),
    enabled: !!id,
    // ROK-1557: a poll roster moves as fast as the poll page (15 s, matching
    // `useSchedulePoll`); nomination-phase callers keep the original 30 s.
    staleTime: matchId === undefined ? 30_000 : 15_000,
  });
}

/** Hook for removing a nomination from a lineup. */
export function useRemoveNomination() {
  const qc = useQueryClient();

  return useMutation<
    void,
    Error,
    { lineupId: number; gameId: number }
  >({
    mutationFn: ({ lineupId, gameId }) => removeNomination(lineupId, gameId),
    onSuccess: (_res, { lineupId }) => {
      void qc.invalidateQueries({ queryKey: [...LINEUPS_PREFIX] });
      invalidateLineupDiscussion(qc, lineupId);
    },
  });
}

/** Hook for creating a new lineup. */
export function useCreateLineup() {
  const qc = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    CreateLineupParams
  >({
    mutationFn: (params) => createLineup(params),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...LINEUPS_PREFIX] });
    },
  });
}

/** Hook for toggling a vote on a nominated game (ROK-936). */
export function useToggleVote() {
  const qc = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    { lineupId: number; gameId: number }
  >({
    mutationFn: ({ lineupId, gameId }) => toggleVote(lineupId, gameId),
    onSuccess: (res, { lineupId }) => {
      applyLineupDetail(qc, lineupId, res);
      invalidateLineupDiscussion(qc, lineupId);
    },
  });
}

/**
 * Hook for setting/clearing the viewer's top pick (ROK-1474).
 *
 * Sibling of {@link useToggleVote} — same `applyLineupDetail` cache write, so
 * the star and the approval it implies land in the same refetch. `gameId:
 * null` clears the star.
 */
export function useSetStar() {
  const qc = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    { lineupId: number; gameId: number | null }
  >({
    mutationFn: ({ lineupId, gameId }) => setStar(lineupId, gameId),
    onSuccess: (res, { lineupId }) => {
      applyLineupDetail(qc, lineupId, res);
      invalidateLineupDiscussion(qc, lineupId);
    },
  });
}

/** Hook for updating lineup title/description (ROK-1063). */
export function useUpdateLineupMetadata() {
  const qc = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    { lineupId: number; body: UpdateLineupMetadataParams }
  >({
    mutationFn: ({ lineupId, body }) => updateLineupMetadata(lineupId, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...LINEUPS_PREFIX] });
    },
  });
}

/** Hook for transitioning a lineup to a new status. */
export function useTransitionLineupStatus() {
  const qc = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    { lineupId: number; body: { status: string; decidedGameId?: number | null } }
  >({
    mutationFn: ({ lineupId, body }) => transitionLineupStatus(lineupId, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...LINEUPS_PREFIX] });
    },
  });
}

/** Hook for adding invitees to a private lineup (ROK-1065). */
export function useAddLineupInvitees() {
  const qc = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    { lineupId: number; userIds: number[] }
  >({
    mutationFn: ({ lineupId, userIds }) =>
      addLineupInvitees(lineupId, userIds),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...LINEUPS_PREFIX] });
    },
  });
}

/** Hook for removing an invitee from a private lineup (ROK-1065). */
export function useRemoveLineupInvitee() {
  const qc = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    { lineupId: number; userId: number }
  >({
    mutationFn: ({ lineupId, userId }) =>
      removeLineupInvitee(lineupId, userId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...LINEUPS_PREFIX] });
    },
  });
}

/**
 * Public-share fetch error surfaced through TanStack Query so the page
 * component can branch on `error.status === 404` and render the fallback
 * UI without a redirect.
 */
export interface PublicLineupQueryError {
  status?: number;
  message?: string;
}

/**
 * Hook for fetching a public lineup by slug (ROK-1067). Un-authed.
 * Disabled until a slug is available. Never retries on 404 — the page
 * shows a "no longer available" fallback instead.
 */
export function usePublicLineup(slug: string | undefined) {
  return useQuery<PublicLineupResponseDto, PublicLineupQueryError>({
    queryKey: ['lineups', 'public', slug],
    meta: VIEWER_INDEPENDENT_META, // getPublicLineup: raw fetch, no bearer (ROK-2334)
    queryFn: () => getPublicLineup(slug!),
    enabled: !!slug,
    retry: false,
    staleTime: 30_000,
  });
}

/** Hook for toggling the public-share flag on a lineup (ROK-1067). */
export function useTogglePublicShare() {
  const qc = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    { lineupId: number; enabled: boolean }
  >({
    mutationFn: ({ lineupId, enabled }) => togglePublicShare(lineupId, enabled),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...LINEUPS_PREFIX] });
    },
  });
}

/** Hook for aborting a lineup (ROK-1062). */
export function useAbortLineup() {
  const qc = useQueryClient();

  return useMutation<
    LineupDetailResponseDto,
    Error,
    { lineupId: number; body: AbortLineupDto }
  >({
    mutationFn: ({ lineupId, body }) => abortLineup(lineupId, body),
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({
        queryKey: [...DETAIL_KEY, variables.lineupId],
      });
      void qc.invalidateQueries({ queryKey: [...LINEUPS_PREFIX] });
      // ROK-1207: the detail-page banner is driven off the activity log
      // (`lineup_aborted` entry). Invalidate the timeline so the banner
      // appears immediately for the operator who just clicked Abort, instead
      // of waiting for the 30s staleTime to expire.
      void qc.invalidateQueries({
        queryKey: ['activity-timeline', 'lineup', variables.lineupId],
      });
    },
  });
}
