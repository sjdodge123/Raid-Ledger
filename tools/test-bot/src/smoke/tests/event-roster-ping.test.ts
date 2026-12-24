/**
 * ROK-2390 — `@event` in an event's Discord planning post pings the roster.
 * Non-hub variant: a non-hub event's registry post (the run's shared forum is
 * the event-planning forum). The companion bot is linked to the seed cast's
 * `member` (A) and signs up, so it is a valid author; `officer` (B) is linked
 * to a synthetic snowflake (assert on content, no real user needed) and `gm`
 * (C) keeps the seed's id — both are signed up and get a bell.
 * 1. The bot posts `Heads up @event, start moved` → the app bot posts a
 *    `📣` mention carrying `<@B>` and never `<@A>` (the author), and B + C
 *    get an `event_roster_ping` bell for this event.
 * 2. A second `@event` inside the 10-minute cooldown → the app bot replies
 *    to THAT message with the `⏳` cooldown text.
 * Negative cases (code span, webhook copy) stay in the unit specs: a
 * "nothing happened" smoke assertion would need a sleep.
 * ROK-2393 variant: the first ping mentions the empty `event` role instead
 * and the cooldown ping is the plain text, so both forms share one cooldown.
 * It SKIPS (no assertions) when the guild has no empty `event` role — the
 * app bot lacks Manage Roles there. The ROK-2390 test stays text-only.
 * `finally` deletes the post and event, re-links B to its seed id and the
 * companion bot to the DM recipient.
 */
import type { Message, ThreadChannel } from "discord.js";
import { getGuild } from "../../client.js";
import { pollForCondition } from "../../helpers/polling.js";
import { createEvent, getNotificationsFor, linkDiscord, signupAs } from "../fixtures.js";
import type { SmokeTest, TestContext } from "../types.js";
import { expectResolvedForum } from "./event-planning-nonhub-event.test.js";
import { postCreatedOnAnnounce } from "./forum-starter-card.helpers.js";
import { farOffTimes, fail, setup, teardown, TIMEOUT_MS, type Made } from "./hub-forum-discord-outbound.test.js";
import { BOT_NAME, relinkDmRecipient, seededMember } from "./hub-forum-discord-signup-lines.test.js";

const BELL_TYPE = "event_roster_ping";

interface CastUser {
  userId: number;
  username: string;
  discordId: string;
}

/** A seed-guild cast user (`gm`, `officer`, …) with its seeded Discord id. */
function castUser(users: unknown, role: string): CastUser {
  const u: unknown = typeof users === "object" && users !== null ? Reflect.get(users, role) : null;
  const field = (k: string): unknown => (typeof u === "object" && u !== null ? Reflect.get(u, k) : null);
  const userId = field("userId");
  const username = field("username");
  const discordId = field("discordId");
  if (typeof userId !== "number" || typeof username !== "string" || typeof discordId !== "string") {
    return fail(`seed-guild: no ${role} user`, users);
  }
  return { userId, username, discordId };
}

/** An 18-digit snowflake-shaped id no real Discord user owns. */
export function syntheticSnowflake(): string {
  return `4790${String(Date.now()).padStart(14, "0")}`;
}

/** Messages in the post NOT written by the companion bot, newest first. */
async function appMessages(post: ThreadChannel, me: string): Promise<Message[]> {
  const msgs = await post.messages.fetch({ limit: 50 });
  return [...msgs.values()].filter((m) => m.author.id !== me);
}

async function expectRosterMention(post: ThreadChannel, me: string, b: string): Promise<void> {
  let seen: string[] = [];
  let line: string;
  try {
    line = await pollForCondition(async () => {
      const msgs = await appMessages(post, me);
      seen = msgs.map((m) => m.content);
      return seen.find((c) => c.startsWith("📣") && c.includes(`<@${b}>`)) ?? null;
    }, TIMEOUT_MS);
  } catch {
    return fail(`ROK-2390: expected a "📣" roster mention with <@${b}> in post ${post.id}`, seen);
  }
  if (line.includes(`<@${me}>`)) fail("ROK-2390: the roster mention must not ping its author", line);
}

async function expectBell(ctx: TestContext, userId: number, eventId: number): Promise<void> {
  let seen: unknown = null;
  try {
    await pollForCondition(async () => {
      const rows = await getNotificationsFor(ctx.api, userId, BELL_TYPE, 20);
      seen = rows;
      return rows.some((r) => r.payload?.rosterPingEventId === eventId) ? true : null;
    }, TIMEOUT_MS);
  } catch {
    fail(`ROK-2390: user ${userId} should get an ${BELL_TYPE} bell for event ${eventId}`, seen);
  }
}

async function expectCooldownReply(post: ThreadChannel, me: string, to: string): Promise<void> {
  let seen: { content: string; ref: string | undefined }[] = [];
  try {
    await pollForCondition(async () => {
      const msgs = await appMessages(post, me);
      seen = msgs.map((m) => ({ content: m.content, ref: m.reference?.messageId }));
      return seen.some((m) => m.ref === to && m.content.startsWith("⏳")) ? true : null;
    }, TIMEOUT_MS);
  } catch {
    fail(`ROK-2390: expected a "⏳" cooldown reply to message ${to} in post ${post.id}`, seen);
  }
}

async function deletePost(postId: string | null): Promise<void> {
  if (postId === null) return;
  const ch = await getGuild().channels.fetch(postId, { force: true }).catch(() => null);
  await ch?.delete("ROK-2390 smoke teardown").catch((err: unknown) => {
    console.warn(`  post ${postId} delete failed: ${String(err)}`);
  });
}

async function restoreLink(ctx: TestContext, u: CastUser | null): Promise<void> {
  if (u === null) return;
  await linkDiscord(ctx.api, u.userId, u.discordId, u.username).catch((err: unknown) => {
    console.warn(`  re-link of ${u.username} failed: ${String(err)}`);
  });
}

/**
 * ROK-2393 — the empty, mentionable `event` role the app bot provisions on
 * connect (it needs Manage Roles in the test guild). A mention of it counts
 * as `@event`; the role has no members, so it pings nobody. Same choice as
 * the app: the OLDEST role named `event`, and never one that has members.
 * Null when there is none.
 */
async function eventRoleId(): Promise<string | null> {
  const roles = [...(await getGuild().roles.fetch()).values()].filter((r) => r.name === "event");
  roles.sort((a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1));
  const role = roles[0];
  return role !== undefined && role.members.size === 0 ? role.id : null;
}

type PingForm = { kind: "text" } | { kind: "role"; roleId: string };

/** One `@event` message in the given form (the role form mentions only the role). */
function sendPing(post: ThreadChannel, form: PingForm, text: string): Promise<Message> {
  if (form.kind === "text") return post.send(`@event ${text}`);
  return post.send({ content: `<@&${form.roleId}> ${text}`, allowedMentions: { roles: [form.roleId] } });
}

async function rosterPingNonHub(ctx: TestContext, form: PingForm): Promise<void> {
  const made: Made = {};
  const me = ctx.testBotDiscordId;
  let postId: string | null = null;
  let officer: CastUser | null = null;
  try {
    const { forum, users } = await setup(ctx);
    await expectResolvedForum(ctx, forum.id);
    const member = seededMember(users);
    const gm = castUser(users, "gm");
    officer = castUser(users, "officer");
    const b = syntheticSnowflake();
    await linkDiscord(ctx.api, member.userId, me, BOT_NAME);
    await linkDiscord(ctx.api, officer.userId, b, officer.username);
    const event = await createEvent(ctx.api, "roster-ping", farOffTimes());
    made.event = event.id;
    const post = await postCreatedOnAnnounce(forum, event.title);
    postId = post.id;
    for (const userId of [member.userId, officer.userId, gm.userId]) await signupAs(ctx.api, event.id, userId);
    await sendPing(post, form, "heads up, start moved");
    await expectRosterMention(post, me, b);
    await expectBell(ctx, officer.userId, event.id);
    await expectBell(ctx, gm.userId, event.id);
    // ROK-2393: the cooldown is shared — the second ping is always plain text.
    const second = await sendPing(post, { kind: "text" }, "one more time");
    await expectCooldownReply(post, me, second.id);
  } finally {
    await deletePost(postId);
    await teardown(ctx, made);
    await restoreLink(ctx, officer);
    await relinkDmRecipient(ctx);
  }
}

async function rosterPingRoleForm(ctx: TestContext): Promise<void> {
  const roleId = await eventRoleId();
  if (roleId === null) {
    console.warn(
      '  event-role smoke SKIPPED: no empty "event" role in the test guild ' +
        "(app bot lacks Manage Roles?) — NO ASSERTIONS RAN",
    );
    return;
  }
  await rosterPingNonHub(ctx, { kind: "role", roleId });
}

export const eventRosterPingTests: SmokeTest[] = [
  {
    name: "event-planning: @event in a non-hub event post pings the roster, then a cooldown reply (ROK-2390)",
    category: "flow",
    serial: true,
    run: (ctx) => rosterPingNonHub(ctx, { kind: "text" }),
  },
  {
    name: "event-planning: a mention of the empty @event role pings the roster; the text form then hits the shared cooldown (ROK-2393)",
    category: "flow",
    serial: true,
    run: rosterPingRoleForm,
  },
];
