/**
 * Lineups API client (ROK-934).
 * Functions for lineup data fetching and game nomination.
 */
import type {
  LineupDetailResponseDto,
  LineupParticipantsResponseDto,
  LineupBannerResponseDto,
  LineupSummaryResponseDto,
  CommonGroundResponseDto,
  NominateGameDto,
  AbortLineupDto,
  PublicLineupResponseDto,
  UpdateLineupMetadataDto,
} from '@raid-ledger/contract';
import { fetchApi } from './fetch-api';
import { encodePathSegment } from './path-segment';
import { API_BASE_URL } from '../config';

/** Query parameters for the Common Ground endpoint. */
export interface CommonGroundParams {
  minOwners?: number;
  maxPlayers?: number;
  /**
   * ROK-1400: minimum online co-op group size. Undefined = filter off.
   * Co-Optimus-verified only — the server applies
   * `cooptimus_online_max >= N`, so NULL and 0 both fail and only a positive
   * Co-Optimus value can match. IGDB `playerCount` is a lobby-size estimate
   * and never satisfies a co-op filter (deliberate; see the comment in
   * `api/src/lineups/common-ground-query.helpers.ts`).
   */
  minOnlineCoop?: number;
  genre?: string;
  search?: string;
  limit?: number;
  /** Explicit lineup to score against (ROK-1065). */
  lineupId?: number;
}

/**
 * Fetch every currently active lineup (ROK-1065).
 * Returns an array ordered newest-first. Was singular pre-ROK-1065.
 */
export async function getActiveLineups(): Promise<
  LineupSummaryResponseDto[]
> {
  return fetchApi('/lineups/active');
}

/** Fetch Common Ground games with filters. */
export async function getCommonGround(
  params: CommonGroundParams = {},
): Promise<CommonGroundResponseDto> {
  const search = new URLSearchParams();
  if (params.minOwners != null) search.set('minOwners', String(params.minOwners));
  if (params.maxPlayers != null) search.set('maxPlayers', String(params.maxPlayers));
  if (params.minOnlineCoop != null)
    search.set('minOnlineCoop', String(params.minOnlineCoop));
  if (params.genre) search.set('genre', params.genre);
  if (params.search) search.set('search', params.search);
  if (params.limit != null) search.set('limit', String(params.limit));
  if (params.lineupId != null) search.set('lineupId', String(params.lineupId));

  const qs = search.toString();
  return fetchApi(`/lineups/common-ground${qs ? `?${qs}` : ''}`);
}

/** Nominate a game into a lineup. */
export async function nominateGame(
  lineupId: number,
  body: NominateGameDto,
): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${lineupId}/nominate`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/**
 * Fetch the lightweight banner data for the Games page hero. `scope` pins it
 * to one lineup — a test seam the API honours only in DEMO_MODE.
 */
export async function getLineupBanner(
  scope?: number,
): Promise<LineupBannerResponseDto | null> {
  if (scope === undefined) return fetchApi('/lineups/banner');
  return fetchApi(`/lineups/banner?lineupId=${scope}`);
}

/** Fetch full lineup detail by ID. */
export async function getLineupById(id: number): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${id}`);
}

/**
 * Fetch the participant roster for a lineup (ROK-1346). Read-open.
 *
 * ROK-1557: pass `matchId` on a scheduling poll — the server then answers
 * from the poll (creator + match members + schedule voters, `voted` meaning
 * "has a slot vote on that match") instead of the nomination phase.
 */
export async function getLineupParticipants(
  id: number,
  matchId?: number,
): Promise<LineupParticipantsResponseDto> {
  const query = matchId === undefined ? '' : `?matchId=${matchId}`;
  return fetchApi(`/lineups/${id}/participants${query}`);
}

/** Remove a nomination from a lineup. */
export async function removeNomination(lineupId: number, gameId: number): Promise<void> {
  return fetchApi(`/lineups/${lineupId}/nominations/${gameId}`, { method: 'DELETE' });
}

/** Parameters for creating a lineup. */
export interface CreateLineupParams {
  /** Operator-authored title (required, 1-100 chars, ROK-1063). */
  title: string;
  /** Optional markdown description (<=500 chars, ROK-1063). */
  description?: string | null;
  targetDate?: string | null;
  buildingDurationHours?: number;
  votingDurationHours?: number;
  decidedDurationHours?: number;
  matchThreshold?: number;
  votesPerPlayer?: number;
  defaultTiebreakerMode?: 'bracket' | 'veto' | null;
  /** Optional per-lineup Discord channel override (ROK-1064). */
  channelOverrideId?: string | null;
  /** Lineup visibility — 'public' (default) or 'private' (ROK-1065). */
  visibility?: 'public' | 'private';
  /**
   * Explicit invitees when visibility === 'private' (ROK-1065).
   * Server enforces that private lineups carry at least one invitee.
   */
  inviteeUserIds?: number[];
  /**
   * Public-share toggle (ROK-1067). Default true on the server; pass
   * `false` to opt out. Forced false for private lineups.
   */
  publicShareEnabled?: boolean;
}

/** Create a new lineup with optional duration params. */
export async function createLineup(
  params: CreateLineupParams,
): Promise<LineupDetailResponseDto> {
  return fetchApi('/lineups', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

/**
 * Parameters for updating lineup metadata (ROK-1063). ROK-1710: an optional
 * `nominationTargetPct` (1-100, or null = off) edits the early-advance target;
 * leave the key out to keep the stored one. Only accepted while building (409).
 */
export type UpdateLineupMetadataParams = UpdateLineupMetadataDto;

/** Update a lineup's title, description and/or nomination target (ROK-1063, ROK-1710). */
export async function updateLineupMetadata(
  lineupId: number,
  body: UpdateLineupMetadataParams,
): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${lineupId}/metadata`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

/** Toggle a vote on a nominated game (ROK-936). */
export async function toggleVote(
  lineupId: number,
  gameId: number,
): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${lineupId}/vote`, {
    method: 'POST',
    body: JSON.stringify({ gameId }),
  });
}

/**
 * Set or clear the caller's top pick on a lineup (ROK-1474).
 *
 * `gameId: null` clears the star — a voter may star nothing, so "no
 * selection" is sent explicitly rather than by omitting the field. Starring
 * a game the caller has not approved also creates the approval (server-side,
 * one transaction), so the returned detail may carry a new `myVotes` entry.
 */
export async function setStar(
  lineupId: number,
  gameId: number | null,
): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${lineupId}/star`, {
    method: 'POST',
    body: JSON.stringify({ gameId }),
  });
}

/** Transition a lineup to a new status. */
export async function transitionLineupStatus(
  lineupId: number,
  body: { status: string; decidedGameId?: number | null },
): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${lineupId}/status`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

/**
 * Add one or more invitees to a private lineup (ROK-1065).
 * Returns the refreshed lineup detail so the UI can update the roster
 * inline without a separate refetch.
 */
export async function addLineupInvitees(
  lineupId: number,
  userIds: number[],
): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${lineupId}/invitees`, {
    method: 'POST',
    body: JSON.stringify({ userIds }),
  });
}

/** Remove a single invitee from a private lineup (ROK-1065). */
export async function removeLineupInvitee(
  lineupId: number,
  userId: number,
): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${lineupId}/invitees/${userId}`, {
    method: 'DELETE',
  });
}

/**
 * Abort a lineup (ROK-1062). Admin/operator only; force-archives the
 * lineup with an optional reason recorded in activity log + Discord embed.
 */
export async function abortLineup(
  lineupId: number,
  body: AbortLineupDto,
): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${lineupId}/abort`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/**
 * Toggle the public-share flag on a lineup (ROK-1067). Operator-only.
 * Disabling preserves the slug; re-enabling restores access via the same URL.
 */
export async function togglePublicShare(
  lineupId: number,
  enabled: boolean,
): Promise<LineupDetailResponseDto> {
  return fetchApi(`/lineups/${lineupId}/public-share`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled }),
  });
}

/** Error surface for `getPublicLineup` so the hook can branch on 404. */
export interface PublicLineupFetchError extends Error {
  status: number;
}

/**
 * Fetch a public lineup by slug (ROK-1067). Un-authed — does NOT use the
 * shared `fetchApi` because that wrapper attaches the auth bearer and
 * `credentials: 'include'`. The public route must be reachable from a
 * logged-out browser. Throws a `PublicLineupFetchError` with `status` set
 * so the hook can render the 404 fallback without a login redirect.
 */
export async function getPublicLineup(
  slug: string,
): Promise<PublicLineupResponseDto> {
  const res = await fetch(`${API_BASE_URL}/lineups/public/${encodePathSegment(slug)}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    const err = new Error(`Public lineup fetch failed: ${res.status}`) as
      PublicLineupFetchError;
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as PublicLineupResponseDto;
}
