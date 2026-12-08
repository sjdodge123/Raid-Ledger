/**
 * ROK-2434 (ROK-2419 Q1, ruled "close at once") — a hub with NO bound forum
 * has an event whose post sits in the event-planning forum; binding a forum
 * to that hub closes the post at once: the bind writes `closes_at = now`
 * (`event-planning-posts.bind-close.ts`, called from `bindLocked`) and kicks
 * the lock sweep, which locks + archives the Discord post. Without the hook
 * nothing would ever close it: the event is two days out.
 *
 * The hub is a fresh `seed-guild` hub (the fixture the shared forum and the
 * binding test bind). It joins the run's shared forum in `existing` mode —
 * the forum is the event-planning forum, already has the bot's webhook (no
 * new webhook create, see `hub-forum-shared.ts`) and is deleted at run
 * teardown, so the extra hub tag never outlives the run. Joining turns on the
 * forum's Require tags for the rest of the run (`shouldRequireTags`; nothing
 * turns it off), so this test is registered LAST in `hub-forum-discord.suite.ts`.
 *
 * Cleanup (unbind, the post, the event) runs in `finally`; a cleanup failure
 * fails the test unless the test already failed (then it is logged, and the
 * first failure is the one reported).
 */
import type { ThreadChannel } from "discord.js";
import { getGuild } from "../../client.js";
import { pollForCondition } from "../../helpers/polling.js";
import { createEvent } from "../fixtures.js";
import type { SmokeTest, TestContext } from "../types.js";
import { expectResolvedForum } from "./event-planning-nonhub-event.test.js";
import { postCreatedOnAnnounce } from "./forum-starter-card.helpers.js";
import { farOffTimes, fail, setup, TIMEOUT_MS } from "./hub-forum-discord-outbound.test.js";

const SEED_GUILD = "/admin/test/wow/seed-guild";
const route = (hubId: number) => `/guilds/${String(hubId)}/forum-discord`;

/** What `finally` must undo, set as soon as each thing exists. */
interface Made {
  hub?: number;
  bound?: boolean;
  event?: number;
  postId?: string;
}

/** A fresh hub on a fresh game; asserted unbound (the test's premise). */
async function seedUnboundHub(ctx: TestContext, made: Made): Promise<{ hubId: number; gameId: number }> {
  const res = await ctx.api.post<{ guildId?: unknown; gameId?: unknown }>(SEED_GUILD, {
    name: `SF-BC ${Date.now().toString(36)}`,
  });
  if (typeof res.guildId !== "number" || typeof res.gameId !== "number") {
    return fail("seed-guild: expected { guildId: number, gameId: number }", res);
  }
  made.hub = res.guildId;
  const status = await ctx.api.get<{ binding?: unknown }>(route(res.guildId));
  if (status.binding !== null) fail("precondition: the fresh hub should have no bound forum", status);
  return { hubId: res.guildId, gameId: res.gameId };
}

/** The post as Discord serves it now (cache bypassed). */
async function threadState(postId: string): Promise<{ locked: boolean | null; archived: boolean | null } | null> {
  const ch = await getGuild().channels.fetch(postId, { force: true }).catch(() => null);
  return ch?.isThread() ? { locked: ch.locked, archived: ch.archived } : null;
}

/** Precondition: before the bind the event-planning post is open. */
async function expectOpen(post: ThreadChannel): Promise<void> {
  const state = await threadState(post.id);
  if (!state || state.locked === true || state.archived === true) {
    fail(`precondition: event-planning post ${post.id} should be open before the bind`, state);
  }
}

/** The assertion: the bind alone closes the post (locked AND archived). */
async function expectClosedByBind(postId: string, hubId: number): Promise<void> {
  let last: unknown = null;
  try {
    await pollForCondition(async () => {
      const state = await threadState(postId);
      last = state;
      return state?.locked === true && state.archived === true ? true : null;
    }, TIMEOUT_MS);
  } catch {
    fail(
      `ROK-2434: binding a forum to hub ${String(hubId)} should close its event's event-planning post ${postId} at once (locked AND archived)`,
      last,
    );
  }
}

/** Delete this test's post by id; a post that is already gone is fine, a failed delete throws. */
async function deletePostStrict(postId: string): Promise<void> {
  const ch = await getGuild().channels.fetch(postId, { force: true }).catch(() => null);
  if (ch) await ch.delete("ROK-2434 smoke cleanup");
}

/** Undo in reverse order; returns what failed (never throws). */
async function cleanup(ctx: TestContext, made: Made): Promise<string[]> {
  const errors: string[] = [];
  const step = async (what: string, fn: () => Promise<unknown>) => {
    await fn().catch((err: unknown) => errors.push(`${what}: ${String(err)}`));
  };
  if (made.bound === true && made.hub !== undefined) {
    const hub = made.hub;
    await step(`unbind hub ${String(hub)}`, () => ctx.api.delete(route(hub)));
  }
  if (made.postId !== undefined) {
    const postId = made.postId;
    await step(`delete post ${postId}`, () => deletePostStrict(postId));
  }
  if (made.event !== undefined) {
    const event = made.event;
    await step(`delete event ${String(event)}`, () => ctx.api.delete(`/events/${String(event)}`));
  }
  return errors;
}

async function bindClosesPlanningPost(ctx: TestContext): Promise<void> {
  const made: Made = {};
  let failed = false;
  try {
    const { forum } = await setup(ctx);
    await expectResolvedForum(ctx, forum.id);
    const { hubId, gameId } = await seedUnboundHub(ctx, made);
    const event = await createEvent(ctx.api, "bind-closes", { guildId: hubId, gameId, ...farOffTimes() });
    made.event = event.id;
    const post = await postCreatedOnAnnounce(forum, event.title);
    made.postId = post.id;
    await expectOpen(post);
    made.bound = true; // set before the PUT: a bind that lands but times out client-side is still undone
    await ctx.api.put(route(hubId), { mode: "existing", channelId: forum.id, ack: true });
    await expectClosedByBind(post.id, hubId);
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    const errors = await cleanup(ctx, made);
    if (errors.length > 0) {
      if (failed) console.error(`  bind-closes cleanup failed too: ${errors.join("; ")}`);
      else fail("ROK-2434 smoke cleanup failed", errors);
    }
  }
}

export const eventPlanningBindClosesTests: SmokeTest[] = [
  {
    name: "event-planning: binding a forum to a hub closes its event's event-planning post at once — locked + archived (ROK-2434)",
    category: "flow",
    serial: true,
    run: bindClosesPlanningPost,
  },
];
