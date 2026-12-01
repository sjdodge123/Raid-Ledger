import { z } from 'zod';
import { HubForumReplySchema } from './hub-forum.schema.js';

// ============================================================
// Event roster ping — `@event` in an event discussion (ROK-2390)
// ============================================================

/**
 * What an `@event` in an event discussion reply did. `sent` = the roster was
 * pinged (`pinged` = distinct people reached, bell or Discord mention); `cooldown` = the event was pinged in
 * the last 10 minutes; `nobody` = nobody else is signed up; `not_signed_up` =
 * the author holds no `signed_up` / `tentative` signup.
 */
export const rosterPingOutcomeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('sent'), pinged: z.number().int().min(0) }),
  z.object({
    status: z.literal('cooldown'),
    retryInSec: z.number().int().min(1),
  }),
  z.object({ status: z.literal('nobody') }),
  z.object({ status: z.literal('not_signed_up') }),
]);
export type RosterPingOutcome = z.infer<typeof rosterPingOutcomeSchema>;

/**
 * `POST /events/:id/discussion/replies` — the created reply, plus the roster
 * ping outcome when (and only when) its body contained an `@event` token.
 */
export const eventDiscussionReplyCreatedSchema = HubForumReplySchema.extend({
  rosterPing: rosterPingOutcomeSchema.optional(),
});
export type EventDiscussionReplyCreated = z.infer<
  typeof eventDiscussionReplyCreatedSchema
>;
