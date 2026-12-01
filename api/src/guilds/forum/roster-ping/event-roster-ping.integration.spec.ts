/**
 * ROK-2390 — `@event` through the web reply route against a real database:
 * the outcome on the 201 body (sent / cooldown / nobody), the bell rows for
 * every eligible signup but the author, and the signed-up-only rule (a
 * non-signed-up officer is refused before any ping, operator ruling 1).
 */
import type { EventDiscussionReplyCreated } from '@raid-ledger/contract';
import { and, eq, sql } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import {
  as,
  bootDiscussion,
  newScene,
  resetThrottles,
  setSignupStatus,
  type Actor,
  type DiscussionCtx,
  type Scene,
} from '../event-discussion/event-discussion.test-fixtures';
import { eventDiscussionPath } from './roster-ping.copy';

let ctx: DiscussionCtx;

beforeAll(async () => {
  ctx = await bootDiscussion('rosterping');
});

beforeEach(() => {
  resetThrottles(ctx);
});

async function post(
  s: Scene,
  who: Actor,
  body: string,
): Promise<{ status: number; reply: EventDiscussionReplyCreated }> {
  const path = `/events/${s.eventId}/discussion/replies`;
  const res = await as(ctx, who, 'post', path, { body });
  return { status: res.status, reply: res.body as EventDiscussionReplyCreated };
}

/** The bell rows of this event's roster pings: recipient → payload link. */
async function bells(eventId: number): Promise<Map<number, unknown>> {
  const n = schema.notifications;
  const rows = await ctx.posts.testApp.db
    .select({ userId: n.userId, payload: n.payload })
    .from(n)
    .where(
      and(
        eq(n.type, 'event_roster_ping'),
        sql`${n.payload}->>'rosterPingEventId' = ${String(eventId)}`,
      ),
    );
  return new Map(rows.map((r) => [r.userId, r.payload]));
}

const idsOf = (...who: Actor[]) => who.map((w) => ctx.ids[w]).sort();

/** Deactivates (or reactivates) a fixture user shared across scenes. */
async function setDeactivated(who: Actor, at: Date | null): Promise<void> {
  await ctx.posts.testApp.db
    .update(schema.users)
    .set({ deactivatedAt: at })
    .where(eq(schema.users.id, ctx.ids[who]));
}

describe('ROK-2390 — @event on the web reply route', () => {
  it('pings signed_up (bench incl.) + tentative but the author; declined gets nothing', async () => {
    const s = await newScene(ctx);
    await setSignupStatus(ctx, s.eventId, 'declined', 'declined');
    const { status, reply } = await post(s, 'signed', 'start moved @event');
    expect(status).toBe(201);
    expect(reply.rosterPing).toEqual({ status: 'sent', pinged: 3 });
    const rows = await bells(s.eventId);
    expect([...rows.keys()].sort()).toEqual(idsOf('bench', 'pug', 'tentative'));
    expect(rows.get(ctx.ids.bench)).toEqual({
      link: eventDiscussionPath(s.eventId),
      rosterPingEventId: s.eventId,
    });
  });

  it('a second @event inside 10 minutes is a cooldown and adds no bells', async () => {
    const s = await newScene(ctx);
    expect((await post(s, 'signed', '@event one')).reply.rosterPing).toEqual({
      status: 'sent',
      pinged: 4,
    });
    const second = await post(s, 'tentative', '@event two');
    expect(second.status).toBe(201);
    const ping = second.reply.rosterPing;
    expect(ping?.status).toBe('cooldown');
    const retry = ping?.status === 'cooldown' ? ping.retryInSec : -1;
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(600);
    expect((await bells(s.eventId)).size).toBe(4);
  });

  it('nobody else signed up → nobody, no bells', async () => {
    const s = await newScene(ctx);
    for (const who of ['bench', 'pug', 'declined', 'tentative'] as const) {
      await setSignupStatus(ctx, s.eventId, who, 'declined');
    }
    const { reply } = await post(s, 'signed', '@event anyone?');
    expect(reply.rosterPing).toEqual({ status: 'nobody' });
    expect((await bells(s.eventId)).size).toBe(0);
  });

  it('a plain reply or a code-span @event carries no rosterPing', async () => {
    const s = await newScene(ctx);
    for (const body of ['see you there', 'type `@event` to ping']) {
      const { status, reply } = await post(s, 'signed', body);
      expect(status).toBe(201);
      expect(reply).not.toHaveProperty('rosterPing');
    }
    expect((await bells(s.eventId)).size).toBe(0);
  });

  it('a non-signed-up officer is refused before any ping (signed-up only)', async () => {
    const s = await newScene(ctx);
    const { status } = await post(s, 'officerA', '@event from staff');
    expect(status).toBe(403);
    expect((await bells(s.eventId)).size).toBe(0);
  });

  it('a deactivated signer gets no bell and is not counted (review MINOR-3)', async () => {
    const s = await newScene(ctx);
    await setDeactivated('bench', new Date());
    try {
      const { reply } = await post(s, 'signed', '@event heads up');
      expect(reply.rosterPing).toEqual({ status: 'sent', pinged: 3 });
      const rows = await bells(s.eventId);
      expect([...rows.keys()].sort()).toEqual(
        idsOf('declined', 'pug', 'tentative'),
      );
    } finally {
      await setDeactivated('bench', null);
    }
  });
});

describe('ROK-2390 — @event through the hub Forum tab (Codex P2-1)', () => {
  it('a reply on the event thread pings once and returns the outcome', async () => {
    const s = await newScene(ctx);
    const path = `/guilds/${s.guildId}/forum/${s.threadId}/replies`;
    const res = await as(ctx, 'signed', 'post', path, { body: '@event go' });
    expect(res.status).toBe(201);
    const reply = res.body as EventDiscussionReplyCreated;
    expect(reply.rosterPing).toEqual({ status: 'sent', pinged: 4 });
    expect((await bells(s.eventId)).size).toBe(4);
    const again = await post(s, 'tentative', '@event again');
    expect(again.reply.rosterPing?.status).toBe('cooldown');
    expect((await bells(s.eventId)).size).toBe(4);
  });

  it('a plain hub thread reply never carries rosterPing', async () => {
    const s = await newScene(ctx);
    const created = await as(
      ctx,
      'signed',
      'post',
      `/guilds/${s.guildId}/forum`,
      {
        title: 'Plain',
        body: 'not an event thread',
      },
    );
    const threadId = (created.body as { id: number }).id;
    const path = `/guilds/${s.guildId}/forum/${threadId}/replies`;
    const res = await as(ctx, 'signed', 'post', path, { body: '@event hi' });
    expect(res.status).toBe(201);
    expect(res.body).not.toHaveProperty('rosterPing');
  });
});
