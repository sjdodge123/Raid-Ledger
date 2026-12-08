/**
 * Every hub ↔ Discord forum smoke test (ROK-2208, ROK-2260, ROK-2271, ROK-2272, ROK-2292, ROK-2297, ROK-2390, ROK-2419, ROK-2434), in
 * run order — one import for `run.ts`, which sits at the max-lines limit.
 * The runner's teardown calls `releaseSharedHubForum` (the run's shared forum).
 */
import type { SmokeTest } from "../types.js";
export { releaseSharedHubForum } from "./hub-forum-shared.js";
import { hubForumDiscordBindingTests } from "./hub-forum-discord-binding.test.js";
import { hubForumDiscordInboundTests } from "./hub-forum-discord-inbound.test.js";
import { hubForumDiscordOutboundTests } from "./hub-forum-discord-outbound.test.js";
import { hubForumDiscordSignupLineTests } from "./hub-forum-discord-signup-lines.test.js";
import { eventPlanningNonHubEventTests } from "./event-planning-nonhub-event.test.js";
import { eventPlanningUnboundHubTests } from "./event-planning-unbound-hub.test.js";
import { forumStarterCardTests } from "./forum-starter-card.test.js";
import { hubPollForumTests } from "./hub-poll-forum.test.js";
import { hubForumChatCopyTests } from "./hub-forum-chat-copy.test.js";
import { eventPlanningNonHubPollTests } from "./event-planning-nonhub-poll.test.js";
import { eventRosterPingTests } from "./event-roster-ping.test.js";
import { eventPlanningBindClosesTests } from "./event-planning-bind-closes.test.js";

export const hubForumDiscordTests: SmokeTest[] = [
  ...hubForumDiscordBindingTests,
  ...hubForumDiscordOutboundTests,
  ...hubForumDiscordSignupLineTests,
  ...eventPlanningNonHubEventTests,
  ...eventPlanningUnboundHubTests,
  ...eventRosterPingTests,
  ...forumStarterCardTests,
  ...hubPollForumTests,
  ...hubForumChatCopyTests,
  ...eventPlanningNonHubPollTests,
  ...hubForumDiscordInboundTests,
  // LAST: joining the shared forum turns its Require tags on for the rest of the run.
  ...eventPlanningBindClosesTests,
];
