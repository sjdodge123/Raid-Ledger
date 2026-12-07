import type {
    CreatePugSlotDto,
    UpdatePugSlotDto,
    PugSlotResponseDto,
    PugSlotListResponseDto,
    InviteCodeResolveResponseDto,
    EventInviteLinkResponseDto,
    ShareEventResponseDto,
    PugRole,
    InviteCharactersResultDto,
} from '@raid-ledger/contract';
import { InviteCharactersResultSchema } from '@raid-ledger/contract';
import { fetchApi } from './fetch-api';
import { encodePathSegment } from './path-segment';

// -- PUG Slots (ROK-262) --

/** List PUG slots for an event */
export async function getEventPugs(
    eventId: number,
): Promise<PugSlotListResponseDto> {
    return fetchApi(`/events/${eventId}/pugs`);
}

/**
 * Generate the event's shareable invite link (ROK-1621).
 * Creates no guest roster occupant — the row is materialised on claim.
 */
export async function createEventInviteLink(
    eventId: number,
): Promise<EventInviteLinkResponseDto> {
    return fetchApi(`/events/${eventId}/invite-link`, { method: 'POST' });
}

/** Add a PUG slot to an event */
export async function createPugSlot(
    eventId: number,
    dto: CreatePugSlotDto,
): Promise<PugSlotResponseDto> {
    return fetchApi(`/events/${eventId}/pugs`, {
        method: 'POST',
        body: JSON.stringify(dto),
    });
}

/** Update a PUG slot */
export async function updatePugSlot(
    eventId: number,
    pugId: string,
    dto: UpdatePugSlotDto,
): Promise<PugSlotResponseDto> {
    return fetchApi(`/events/${eventId}/pugs/${encodePathSegment(pugId)}`, {
        method: 'PATCH',
        body: JSON.stringify(dto),
    });
}

/** Remove a PUG slot */
export async function deletePugSlot(
    eventId: number,
    pugId: string,
): Promise<void> {
    return fetchApi(`/events/${eventId}/pugs/${encodePathSegment(pugId)}`, {
        method: 'DELETE',
    });
}

/**
 * Invite a registered member to an event. ROK-2217: `alreadyInvited` is true
 * when the member already held an unanswered invite and no new DM was sent.
 */
export async function inviteMember(
    eventId: number,
    discordId: string,
): Promise<{ message: string; alreadyInvited?: boolean }> {
    return fetchApi(`/events/${eventId}/invite-member`, {
        method: 'POST',
        body: JSON.stringify({ discordId }),
    });
}

/** ROK-2215: invite the owners of up to five characters to an event (creator or staff). */
export async function inviteCharacters(
    eventId: number,
    characterIds: string[],
): Promise<InviteCharactersResultDto> {
    return fetchApi(`/events/${eventId}/invite-characters`, {
        method: 'POST',
        body: JSON.stringify({ characterIds }),
    }, InviteCharactersResultSchema);
}

// -- Discord Member Search (ROK-292) --

export interface DiscordMemberSearchResult {
    discordId: string;
    username: string;
    avatar: string | null;
    isRegistered?: boolean;
}

/** List Discord server members */
export async function listDiscordMembers(): Promise<
    DiscordMemberSearchResult[]
> {
    return fetchApi('/discord/members/list');
}

/** Search Discord server members by username query */
export async function searchDiscordMembers(
    query: string,
): Promise<DiscordMemberSearchResult[]> {
    return fetchApi(
        `/discord/members/search?q=${encodeURIComponent(query)}`,
    );
}

// -- Invite Code (ROK-263) --

/** Resolve an invite code (public, no auth) */
export async function resolveInviteCode(
    code: string,
): Promise<InviteCodeResolveResponseDto> {
    return fetchApi(`/invite/${encodePathSegment(code)}`);
}

/** Claim an invite code (requires auth, ROK-394) */
export async function claimInviteCode(
    code: string,
    role?: PugRole,
    characterId?: string,
): Promise<{
    type: 'signup' | 'claimed';
    eventId: number;
    discordServerInviteUrl?: string;
}> {
    const body: Record<string, unknown> = {};
    if (role) body.role = role;
    if (characterId) body.characterId = characterId;
    return fetchApi(`/invite/${encodePathSegment(code)}/claim`, {
        method: 'POST',
        body: JSON.stringify(body),
    });
}

/** Share an event to bound Discord channels */
export async function shareEventToDiscord(
    eventId: number,
): Promise<ShareEventResponseDto> {
    return fetchApi(`/events/${eventId}/share`, { method: 'POST' });
}

/** Regenerate invite code for a PUG slot */
export async function regeneratePugInviteCode(
    eventId: number,
    pugId: string,
): Promise<PugSlotResponseDto> {
    return fetchApi(
        `/events/${eventId}/pugs/${encodePathSegment(pugId)}/regenerate-code`,
        { method: 'POST' },
    );
}
