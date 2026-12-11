/**
 * ROK-2420 AC17 — an S2 bundle parses every member response with the legacy
 * Discord fields absent, so S5 can drop them without breaking open tabs
 * (`schema-skew.ts` recovers from extra keys only, never missing ones).
 */
import { describe, it, expect } from 'vitest';
import type { z } from 'zod';
import {
    AdHocParticipantSchema, Bg3PartyClaimSchema, EventCreatorSchema, GameTopPlayerSchema,
    InterestPlayerPreviewSchema, LineupParticipantSchema, MatchDetailResponseSchema, NowPlayingPlayerSchema,
    PugSlotResponseSchema, RecentPlayerSchema, RosterAssignmentResponseSchema, ScheduleVoteVoterSchema,
    SchedulePollResponseSchema, SignupResponseSchema, SignupUserSchema, SteamHubMemberStatsSchema,
    UserPreviewSchema, UserProfileSchema, UserWithAvailabilitySlotsSchema, ValheimCharacterOwnerSchema,
} from '@raid-ledger/contract';

const LEGACY = ['discordId', 'discordUserId', 'discordAvatarHash'] as const;

const MEMBER_SCHEMAS: ReadonlyArray<[string, z.ZodObject]> = [
    ['UserProfile', UserProfileSchema], ['UserPreview', UserPreviewSchema], ['RecentPlayer', RecentPlayerSchema],
    ['EventCreator', EventCreatorSchema], ['SignupUser', SignupUserSchema], ['SignupResponse', SignupResponseSchema],
    ['RosterAssignmentResponse', RosterAssignmentResponseSchema], ['PugSlotResponse', PugSlotResponseSchema],
    ['AdHocParticipant', AdHocParticipantSchema], ['InterestPlayerPreview', InterestPlayerPreviewSchema],
    ['GameTopPlayer', GameTopPlayerSchema], ['NowPlayingPlayer', NowPlayingPlayerSchema],
    ['LineupParticipant', LineupParticipantSchema], ['UserWithAvailabilitySlots', UserWithAvailabilitySlotsSchema],
    ['SteamHubMemberStats', SteamHubMemberStatsSchema], ['ValheimCharacterOwner', ValheimCharacterOwnerSchema],
    ['Bg3PartyClaim', Bg3PartyClaimSchema],
];

/**
 * Inventory 16-18 keep `discordId` required (nullable) for now: relaxing it breaks the api's
 * scheduling public projection, so it relaxes in S3b (ROK-2420, Lead option b). They still
 * carry the optional proxy fields.
 */
const DEFERRED_TO_S3B: ReadonlyArray<[string, z.ZodObject]> = [
    ['MatchDetail.members[]', MatchDetailResponseSchema.shape.members.element],
    ['SchedulePoll.slots[].votes[]', SchedulePollResponseSchema.shape.slots.element.shape.votes.element],
    ['ScheduleVoteVoter', ScheduleVoteVoterSchema],
];

describe('member schemas tolerate absent legacy Discord fields (ROK-2420 AC17)', () => {
    it.each(MEMBER_SCHEMAS)('%s: every legacy field it declares accepts absence', (_name, schema) => {
        const present = LEGACY.filter((key) => key in schema.shape);
        const required = present.filter((key) => !schema.shape[key]?.safeParse(undefined).success);
        expect(present.length).toBeGreaterThan(0);
        expect(required).toEqual([]);
    });

    it.each([...MEMBER_SCHEMAS, ...DEFERRED_TO_S3B])('%s: declares the optional proxy fields', (_name, schema) => {
        expect(schema.shape['discordAvatarUrl']?.safeParse(undefined).success).toBe(true);
        expect(schema.shape['discordLinked']?.safeParse(undefined).success).toBe(true);
    });

    it('parses a full roster user with no discordId, carrying only the signed URL', () => {
        const parsed = SignupUserSchema.parse({
            id: 7, username: 'Karlach', avatar: null, discordAvatarUrl: '/discord-avatars/u/7/3', discordLinked: true,
        });
        expect(parsed.discordId).toBeUndefined();
        expect(parsed.discordAvatarUrl).toBe('/discord-avatars/u/7/3');
    });
});
