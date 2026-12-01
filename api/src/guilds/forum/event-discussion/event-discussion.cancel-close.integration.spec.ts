/**
 * ROK-2392 (ROK-2272 §3.5 R2) — a cancelled HUB event's thread closes at
 * `cancelled_at + 1 h`, not at the scheduled end + 1 h. The cancel goes
 * through EventsService (CANCELLED → the discussion listener re-syncs), then
 * `dueLockChanges` — the lock sweep's due query — must report the linked
 * Discord post read-only just after that deadline and not just before it.
 * An uncancelled hub event still closes at end + 1 h. Real database.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { waitFor } from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import { EventsService } from '../../../events/events.service';
import { dueLockChanges } from '../discord/hub-forum-discord-event-lock';
import { snowflake } from '../discord/hub-forum-discord.test-fixtures';
import { syncEventDiscussion, WRITE_GRACE_MS } from './event-discussion.sync';

const HOUR = 3_600_000;
const SECOND = 1000;
const threads = schema.hubForumThreads;
let testApp: TestApp;
let seq = 0;

beforeAll(async () => {
  testApp = await getTestApp();
});

async function newHub(): Promise<number> {
  seq += 1;
  const name = `Cancel Close ${seq} ${Date.now()}`;
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: testApp.seed.game.id,
        region: 'us',
        name,
        nameKey: name.toLowerCase(),
        source: 'addon_import',
      })
      .returning(),
    'guild',
  );
  return g.id;
}

/** Bind the hub to a fresh forum, bound a minute ago. */
async function bind(guildId: number): Promise<void> {
  const [f] = nonEmpty(
    await testApp.db
      .insert(schema.hubForumDiscordForums)
      .values({ discordGuildId: snowflake(), channelId: snowflake() })
      .returning({ id: schema.hubForumDiscordForums.id }),
    'forum',
  );
  const at = new Date(Date.now() - 60_000);
  await testApp.db
    .insert(schema.hubForumDiscordBindings)
    .values({ guildId, forumId: f.id, tagId: null, ackAt: at, boundAt: at });
}

/** A sent Discord post for `threadId`. */
async function link(guildId: number, threadId: number): Promise<void> {
  const id = snowflake();
  await testApp.db.insert(schema.hubForumDiscordLinks).values({
    guildId,
    kind: 'thread',
    threadId,
    replyId: null,
    discordThreadId: id,
    discordMessageId: id,
    origin: 'raidledger',
    syncState: 'synced',
  });
}

async function liveThread(eventId: number) {
  const [row] = await testApp.db
    .select()
    .from(threads)
    .where(and(eq(threads.eventId, eventId), isNull(threads.eventDetachedAt)));
  return row;
}

/** A hub event ending in 26 h, with its live thread linked to a Discord post. */
async function linkedHubEvent() {
  const hub = await newHub();
  await bind(hub);
  const end = new Date(Math.floor((Date.now() + 26 * HOUR) / SECOND) * SECOND);
  const [e] = nonEmpty(
    await testApp.db
      .insert(schema.events)
      .values({
        title: 'Ragefire Chasm',
        creatorId: testApp.seed.adminUser.id,
        gameId: testApp.seed.game.id,
        guildId: hub,
        duration: [new Date(end.getTime() - 2 * HOUR), end] as [Date, Date],
      })
      .returning(),
    'event',
  );
  await syncEventDiscussion(testApp.db, e.id);
  const thread = await liveThread(e.id);
  if (!thread) throw new Error(`event ${e.id} has no live thread`);
  const threadId = thread.id;
  await link(hub, threadId);
  return { eventId: e.id, threadId, end };
}

/** The lock sweep's verdict for this post at `now` (undefined = no flip due). */
async function dueAt(eventId: number, threadId: number, now: Date) {
  const rows = await dueLockChanges(testApp.db, now, eventId);
  return rows.find((r) => r.threadId === threadId)?.readOnly;
}

async function cancelledAt(eventId: number): Promise<Date> {
  const [row] = nonEmpty(
    await testApp.db
      .select({ at: schema.events.cancelledAt })
      .from(schema.events)
      .where(eq(schema.events.id, eventId)),
    'event',
  );
  if (!row.at) throw new Error(`event ${eventId} is not cancelled`);
  return row.at;
}

describe('ROK-2392 cancelled hub event closes at cancel + 1 h (integration)', () => {
  it('the cancel listener moves write_closes_at to cancelled_at + 1 h', async () => {
    const { eventId, end } = await linkedHubEvent();
    await testApp.app
      .get(EventsService)
      .cancel(eventId, testApp.seed.adminUser.id, true, {});
    const closeAt = (await cancelledAt(eventId)).getTime() + WRITE_GRACE_MS;
    await waitFor(async () => {
      const t = await liveThread(eventId);
      expect(t?.writeClosesAt?.getTime()).toBe(closeAt);
    }, 5000);
    expect(closeAt).toBeLessThan(end.getTime() + WRITE_GRACE_MS);
  });

  it('the lock sweep closes the post just after cancel + 1 h, not before', async () => {
    const { eventId, threadId } = await linkedHubEvent();
    await testApp.app
      .get(EventsService)
      .cancel(eventId, testApp.seed.adminUser.id, true, {});
    await syncEventDiscussion(testApp.db, eventId);
    const closeAt = (await cancelledAt(eventId)).getTime() + WRITE_GRACE_MS;
    const before = new Date(closeAt - SECOND);
    const after = new Date(closeAt + SECOND);
    expect(await dueAt(eventId, threadId, before)).toBeUndefined();
    expect(await dueAt(eventId, threadId, after)).toBe(true);
  });

  it('an uncancelled hub event still closes at end + 1 h', async () => {
    const { eventId, threadId, end } = await linkedHubEvent();
    const closeAt = end.getTime() + WRITE_GRACE_MS;
    expect((await liveThread(eventId))?.writeClosesAt?.getTime()).toBe(closeAt);
    const inTwoHours = new Date(Date.now() + 2 * HOUR);
    expect(await dueAt(eventId, threadId, inTwoHours)).toBeUndefined();
    expect(await dueAt(eventId, threadId, new Date(closeAt + SECOND))).toBe(
      true,
    );
  });
});
