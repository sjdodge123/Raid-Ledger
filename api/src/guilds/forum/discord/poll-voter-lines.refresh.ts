/**
 * ROK-2295 lane C — keeps each poll voter's line (`🗳 <@id> voted: <t:…>`)
 * listing the slots they hold. The ping service stores the line's message
 * id here on the first committed vote; every coalesced poll-card re-render
 * (`PollForumStarterSync.syncStarter`) then calls `refreshVoterLines`, which
 * re-reads the stored voters' slots in one query and edits only the lines
 * whose slots changed — a vote burst is one edit per changed voter. A post
 * with no hash (lines sent before this story) is left alone. Every Discord /
 * Redis step is best effort.
 *
 * ROK-2466 — a line more than an hour old is no longer edited: the change
 * posts a new line (added / removed dates only, pinging nobody), which then
 * takes the edits for its own hour. A voter an organiser removed from the
 * poll did not vote, so their old line is edited instead.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type Redis from 'ioredis';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { HubForumDiscordOutboundGateway } from './hub-forum-discord-outbound.discord';
import {
  isLineSettled,
  nextLineKey,
  parseVoterLine,
  sameSlots,
  storedLineText,
  storedVoterLines,
  VOTER_ONCE_TTL_SECONDS,
  voterChangeLine,
  voterLinesKey,
  type StoredVoterLine,
} from './hub-forum-discord-poll-voter-pings';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

/**
 * Each user's `yes` slots on the poll, ascending ISO times (a `no` is a
 * decline and is not listed). Every asked user gets an entry.
 */
export async function readVoterSlots(
  db: ForumDiscordDb,
  matchId: number,
  userIds: readonly number[],
): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>(userIds.map((id) => [id, []]));
  if (userIds.length === 0) return out;
  const v = schema.communityLineupScheduleVotes;
  const s = schema.communityLineupScheduleSlots;
  const rows = await db
    .select({ userId: v.userId, at: s.proposedTime })
    .from(v)
    .innerJoin(s, eq(s.id, v.slotId))
    .where(
      and(
        eq(s.matchId, matchId),
        inArray(v.userId, [...userIds]),
        eq(v.stance, 'yes'),
      ),
    )
    .orderBy(asc(s.proposedTime), asc(s.id));
  for (const r of rows) out.get(r.userId)?.push(r.at.toISOString());
  return out;
}

/** Outlives any overlap of two refreshes of one post, not the next vote. */
const NEXT_LINE_CLAIM_SECONDS = 60;

/** False once an organiser removed the user (answering a slot enrols them). */
async function isPollMember(
  db: ForumDiscordDb,
  matchId: number,
  userId: number,
): Promise<boolean> {
  const m = schema.communityLineupMatchMembers;
  const rows = await db
    .select({ id: m.id })
    .from(m)
    .where(and(eq(m.matchId, matchId), eq(m.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

@Injectable()
export class PollVoterLines {
  private readonly logger = new Logger(PollVoterLines.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: ForumDiscordDb,
    private readonly gateway: HubForumDiscordOutboundGateway,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** One voter's slots now (the first line is built from these). */
  async slotsOf(matchId: number, userId: number): Promise<string[]> {
    const all = await readVoterSlots(this.db, matchId, [userId]);
    return all.get(userId) ?? [];
  }

  /** Remember a sent line so later votes find it; a failure is logged. */
  async store(
    discordThreadId: string,
    userId: number,
    line: StoredVoterLine,
  ): Promise<void> {
    try {
      await this.write(voterLinesKey(discordThreadId), userId, line);
    } catch (err) {
      this.warn(`store line for user ${userId} in ${discordThreadId}`, err);
    }
  }

  /** DEMO_MODE fixture: make a post's lines `ms` older; returns how many. */
  async ageLines(discordThreadId: string, ms: number): Promise<number> {
    const key = voterLinesKey(discordThreadId);
    const stored = storedVoterLines(await this.redis.hgetall(key));
    for (const [userId, line] of stored) {
      const postedAt = (line.postedAt ?? Date.now()) - ms;
      await this.write(key, userId, { ...line, postedAt });
    }
    return stored.size;
  }

  /** Edit or follow up every line whose slots changed. Never throws. */
  async refreshVoterLines(
    matchId: number,
    discordThreadId: string,
  ): Promise<void> {
    try {
      const posted = await this.refreshAll(matchId, discordThreadId);
      // A change that landed during a send was read by nobody (an overlapping
      // refresh skips a claimed line), so re-read once; the new lines are
      // fresh, so this pass can only edit them.
      if (posted) await this.refreshAll(matchId, discordThreadId);
    } catch (err) {
      this.warn(`refresh poll ${matchId} lines in ${discordThreadId}`, err);
    }
  }

  /** True when it posted at least one new line. */
  private async refreshAll(
    matchId: number,
    threadId: string,
  ): Promise<boolean> {
    if (!this.gateway.isOnline()) return false;
    const key = voterLinesKey(threadId);
    const stored = storedVoterLines(await this.redis.hgetall(key));
    if (stored.size === 0) return false;
    let posted = false;
    const now = await readVoterSlots(this.db, matchId, [...stored.keys()]);
    for (const [userId, line] of stored) {
      const slots = now.get(userId) ?? [];
      if (sameSlots(slots, line.slots)) continue;
      if (await this.needsNewLine(matchId, userId, line, slots)) {
        const sent = await this.postNext(threadId, userId, line, slots);
        posted = sent || posted;
      } else {
        await this.editOne(key, threadId, userId, { ...line, slots });
      }
    }
    return posted;
  }

  private async needsNewLine(
    matchId: number,
    userId: number,
    line: StoredVoterLine,
    slots: readonly string[],
  ): Promise<boolean> {
    if (!isLineSettled(line, Date.now())) return false;
    return slots.length > 0 || isPollMember(this.db, matchId, userId);
  }

  /**
   * Post the line that follows a settled one. Two refreshes of a post can
   * overlap (the first-vote pass and the card job), and unlike an edit a send
   * is not repeatable, so only the claim's winner sends — and only while
   * `prev` is still the voter's line (a claim can expire under a slow send).
   */
  private async postNext(
    threadId: string,
    userId: number,
    prev: StoredVoterLine,
    slots: string[],
  ): Promise<boolean> {
    const claim = nextLineKey(prev.messageId);
    const { discordId, slots: base } = prev;
    try {
      if (!(await this.claimOnce(claim))) return false;
      if (!(await this.isCurrent(threadId, userId, prev.messageId))) {
        return false;
      }
      const text = voterChangeLine(discordId, base, slots);
      const messageId = await this.gateway.mention(threadId, text, []);
      const postedAt = Date.now();
      const line = { messageId, discordId, slots, postedAt, base };
      await this.store(threadId, userId, line);
      return true;
    } catch (err) {
      this.warn(`post a new line for user ${userId} in ${threadId}`, err);
      await this.redis.del(claim).catch(() => undefined);
      return false;
    }
  }

  private async claimOnce(key: string): Promise<boolean> {
    const ttl = NEXT_LINE_CLAIM_SECONDS;
    return (await this.redis.set(key, '1', 'EX', ttl, 'NX')) !== null;
  }

  /** The post's hash still names `messageId` as this voter's line. */
  private async isCurrent(
    threadId: string,
    userId: number,
    messageId: string,
  ): Promise<boolean> {
    const key = voterLinesKey(threadId);
    const raw = await this.redis.hget(key, String(userId));
    return raw !== null && parseVoterLine(raw)?.messageId === messageId;
  }

  /**
   * One in-place edit; a vanished message (10008 / 404) drops its field. An
   * overlapping refresh may have followed the line up meanwhile: then the
   * hash names the new line and is left alone.
   */
  private async editOne(
    key: string,
    threadId: string,
    userId: number,
    next: StoredVoterLine,
  ): Promise<void> {
    try {
      const content = storedLineText(next);
      const res = await this.gateway.editBotMessage(
        threadId,
        next.messageId,
        content,
      );
      if (!(await this.isCurrent(threadId, userId, next.messageId))) return;
      if (res === 'gone') await this.redis.hdel(key, String(userId));
      else await this.write(key, userId, next);
    } catch (err) {
      this.warn(`edit line for user ${userId} in ${threadId}`, err);
    }
  }

  private async write(
    key: string,
    userId: number,
    line: StoredVoterLine,
  ): Promise<void> {
    await this.redis.hset(key, { [String(userId)]: JSON.stringify(line) });
    await this.redis.expire(key, VOTER_ONCE_TTL_SECONDS);
  }

  private warn(what: string, err: unknown): void {
    const why = err instanceof Error ? err.message : String(err);
    this.logger.warn(`Voter line: could not ${what}: ${why}`);
  }
}
