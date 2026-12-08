/**
 * ROK-2419 — a hub-tagged event whose hub has NO bound Discord forum gets its
 * post in the event-planning forum exactly like a non-hub event (ROK-2272,
 * ROK-2292): created on announce, the event's signup card as starter, tagged
 * only `Event`, dated title, signup lines flushed into it, locked + archived
 * after the event closes.
 *
 * The hub is a fresh `game_server` hub (`/admin/test/channel-lifecycle/seed`,
 * `serverHubWithoutChannel`), so it has no forum binding. The run's shared
 * forum stays bound to ITS hub (`hub-forum-shared.ts`), so the event-planning
 * resolver picks that forum ({@link expectResolvedForum}).
 *
 * F6: the starter names the hub ("Hub: **<name>**" + a Link to `/hubs/<id>`)
 * only while the hub's owning plugin is active (`hub-link.resolver.ts`). A
 * `game_server` hub belongs to Pelican, so this test turns Pelican on first
 * and puts it back afterwards (as `embed-hub-link.test.ts` does). The fallback
 * post for a hub whose plugin is INACTIVE (Q3: still posted, hub not named) is
 * NOT tested yet — neither here nor in the api specs (follow-up).
 * `finally` deletes this test's Discord post and event by id.
 */
import type { Message } from "discord.js";
import { toSimpleMessage } from "../../helpers/messages.js";
import { createEvent, linkDiscord, signupAs } from "../fixtures.js";
import type { SmokeTest, TestContext } from "../types.js";
import { enablePelican } from "./embed-hub-link.test.js";
import {
  closeEvent,
  deletePost,
  expectDatedTitle,
  expectLockedArchived,
  expectOnlyEventTag,
  expectResolvedForum,
  expectSignupLine,
  syncPlanningPost,
} from "./event-planning-nonhub-event.test.js";
import { expectStarterCard, postCreatedOnAnnounce } from "./forum-starter-card.helpers.js";
import { farOffTimes, fail, flushPings, setup, teardown, type Made } from "./hub-forum-discord-outbound.test.js";
import { BOT_NAME, relinkDmRecipient, seededMember } from "./hub-forum-discord-signup-lines.test.js";

const SEED = "/admin/test/channel-lifecycle/seed";
const PELICAN = "pelican";
/** ROK-1895: the card body's "Hub: **<name>**" line. */
const HUB_LINE = /^Hub: \*\*.+\*\*$/m;

interface UnboundHub {
  gameId: number;
  hubId: number;
}

/** A fresh visible `game_server` hub on a fresh game — never bound to a forum. */
async function seedUnboundHub(ctx: TestContext): Promise<UnboundHub> {
  const gameName = `smoke-unbound-hub ${Date.now().toString(36)}`;
  const res = await ctx.api.post<{ gameId?: unknown; hubId?: unknown }>(SEED, {
    gameName,
    serverHubWithoutChannel: true,
  });
  if (typeof res.gameId !== "number" || typeof res.hubId !== "number") {
    return fail("channel-lifecycle seed: expected { gameId: number, hubId: number }", res);
  }
  return { gameId: res.gameId, hubId: res.hubId };
}

/** F6: with the owning plugin active, the starter card names the hub and links it. */
function expectStarterNamesHub(starter: Message, hubId: number): void {
  const simple = toSimpleMessage(starter);
  const descriptions = simple.embeds.map((e) => e.description ?? "");
  if (!descriptions.some((d) => HUB_LINE.test(d))) {
    fail('ROK-2419 F6: the starter card of an unbound hub\'s event should carry a "Hub: **<name>**" line', descriptions);
  }
  const hubPath = `/hubs/${String(hubId)}`;
  const links = simple.components.map((c) => c.url ?? null);
  if (!links.some((u) => u?.endsWith(hubPath) ?? false)) {
    fail(`ROK-2419 F6: the starter card should carry a Link button to ${hubPath}`, links);
  }
}

async function unboundHubEventPost(ctx: TestContext): Promise<void> {
  const made: Made = {};
  const me = ctx.testBotDiscordId;
  let postId: string | null = null;
  const pelicanWasActive = await enablePelican(ctx);
  try {
    const { forum, users } = await setup(ctx);
    await expectResolvedForum(ctx, forum.id);
    const hub = await seedUnboundHub(ctx);
    const member = seededMember(users);
    await linkDiscord(ctx.api, member.userId, me, BOT_NAME);
    const event = await createEvent(ctx.api, "unbound-hub", { guildId: hub.hubId, gameId: hub.gameId, ...farOffTimes() });
    made.event = event.id;
    const announced = await postCreatedOnAnnounce(forum, event.title);
    postId = announced.id;
    if (announced.parentId !== forum.id) fail(`ROK-2419: the post should be in the event-planning forum ${forum.id}`, announced.parentId);
    const starter = await expectStarterCard(announced, event.id, event.title, "bot");
    expectStarterNamesHub(starter, hub.hubId);
    await expectOnlyEventTag(forum.id, announced);
    expectDatedTitle(announced, event.title);
    await syncPlanningPost(ctx, event.id);
    await signupAs(ctx.api, event.id, member.userId);
    const post = await flushPings(ctx, event.id);
    if (post.id !== announced.id) fail(`ROK-2419 AC2: the signup line should go into post ${announced.id}, not another`, post.id);
    await expectSignupLine(post, me);
    await closeEvent(ctx, event.id);
    await expectLockedArchived(post.id);
  } finally {
    await deletePost(postId);
    await teardown(ctx, made);
    await relinkDmRecipient(ctx);
    if (!pelicanWasActive) await ctx.api.post(`/admin/plugins/${PELICAN}/deactivate`).catch(() => undefined);
  }
}

export const eventPlanningUnboundHubTests: SmokeTest[] = [
  {
    name: "event-planning: hub event with no bound hub forum — posted in event-planning on announce, card names the hub, Event-tagged, signup line, locked after close (ROK-2419)",
    category: "flow",
    serial: true,
    run: unboundHubEventPost,
  },
];
