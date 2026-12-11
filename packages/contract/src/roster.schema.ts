import { z } from 'zod';
import { SignupStatusSchema } from './signups.schema.js';

/**
 * Valid role types for roster slots (ROK-114, ROK-183).
 * - tank/healer/dps/flex: MMO-style role-based games
 * - player: Generic numbered slots for non-role games
 * - bench: Overflow/waitlist slots
 */
export const RosterRoleSchema = z.enum(['tank', 'healer', 'dps', 'flex', 'player', 'bench']);
export type RosterRole = z.infer<typeof RosterRoleSchema>;

/**
 * Single roster assignment in a request.
 */
export const RosterAssignmentSchema = z.object({
    /**
     * User ID to assign to the slot. 0 = an anonymous Discord signup with no
     * linked user (ROK-2141) — `signupId` then identifies the row.
     */
    userId: z.number().int().nonnegative(),
    /** Signup ID — the server keys roster writes on it (derived from userId if not provided) */
    signupId: z.number().int().positive().optional(),
    /** Role slot (tank, healer, dps, flex) - null for non-role events */
    slot: RosterRoleSchema.nullable(),
    /** Position within the role (1-based) */
    position: z.number().int().min(1).default(1),
    /** Override flag for off-spec assignments */
    isOverride: z.boolean().default(false),
    /** ROK-461: Character ID to set on the signup (admin assignment) */
    characterId: z.string().uuid().optional(),
});
export type RosterAssignment = z.infer<typeof RosterAssignmentSchema>;

/**
 * Request body for updating roster assignments.
 * PATCH /events/:id/roster
 */
export const UpdateRosterSchema = z.object({
    assignments: z.array(RosterAssignmentSchema),
});
export type UpdateRosterDto = z.infer<typeof UpdateRosterSchema>;

/**
 * Single roster assignment in a response.
 */
export const RosterAssignmentResponseSchema = z.object({
    id: z.number(),
    signupId: z.number(),
    userId: z.number(),
    discordId: z.string().optional(),
    // ROK-2420 S2: the proxy fields readers prefer; legacy Discord fields above are optional (relaxing).
    discordAvatarUrl: z.string().nullable().optional(),
    discordLinked: z.boolean().optional(),
    username: z.string(),
    avatar: z.string().nullable(),
    customAvatarUrl: z.string().nullable().optional(),
    slot: RosterRoleSchema.nullable(),
    position: z.number(),
    isOverride: z.boolean(),
    /** Character info if confirmed (ROK-194: includes avatarUrl) */
    character: z.object({
        id: z.string().uuid(),
        name: z.string(),
        className: z.string().nullable(),
        role: z.string().nullable(),
        avatarUrl: z.string().nullable(),
        /** ROK-1761: lets the web draw the Forever fallback portrait (additive, optional). */
        race: z.string().max(50).nullable().optional(),
        ruleset: z.string().nullable().optional(),
        gameVariant: z.string().max(30).nullable().optional(),
        /** ROK-1761: the character's own game, so a LedgerLink Forever character (variant + ruleset null) still resolves. */
        gameId: z.number().int().nullable().optional(),
    }).nullable(),
    /** ROK-452: Preferred roles the player is willing to play */
    preferredRoles: z.array(z.enum(['tank', 'healer', 'dps'])).nullable().optional(),
    /** ROK-459 / ROK-1237: Signup attendance status — canonical enum (covers departed/roached_out too). */
    signupStatus: SignupStatusSchema.optional(),
    /** ROK-1379 follow-up: running-late marker for the ⏰ roster badge */
    runningLate: z.boolean().optional(),
    /** ROK-1379 follow-up: optional ETA-late minutes (unset in v1) */
    lateMinutes: z.number().int().positive().nullable().optional(),
    /** ROK-1728: signup is tagged by a series membership (`seriesSignupId != null`) */
    inSeries: z.boolean().optional(),
});
export type RosterAssignmentResponse = z.infer<typeof RosterAssignmentResponseSchema>;

/**
 * Response for GET/PATCH /events/:id/roster with assignments.
 */
export const RosterWithAssignmentsSchema = z.object({
    eventId: z.number(),
    /** Users in the signup pool (not yet assigned) */
    pool: z.array(RosterAssignmentResponseSchema),
    /** Users assigned to roster slots */
    assignments: z.array(RosterAssignmentResponseSchema),
    /** Slot configuration for the event (ROK-183: supports generic games) */
    slots: z.object({
        tank: z.number().optional(),
        healer: z.number().optional(),
        dps: z.number().optional(),
        flex: z.number().optional(),
        player: z.number().optional(),  // Generic numbered slots
        bench: z.number().optional(),   // Overflow/waitlist
    }).optional(),
});
export type RosterWithAssignments = z.infer<typeof RosterWithAssignmentsSchema>;
