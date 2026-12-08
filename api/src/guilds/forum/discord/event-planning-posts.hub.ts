/**
 * ROK-2419 — whether a subject's hub lets it post in the event-planning
 * forum. A hub with no bound forum is handled like no hub (operator ruling
 * 2026-12-07); a bound hub keeps its own route; a hidden, archived or
 * missing hub never posts there (F1 / Q4). Read now, every time. Binding a
 * forum closes the hub's live registry posts at once
 * (`EventPlanningBindClose`, ROK-2434); a hide, and an unbind's fallback,
 * still apply at the subject's next lifecycle emit.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import * as schema from '../../../drizzle/schema';
import type { EventPlanningPostSelect } from '../../../drizzle/schema/event-planning-posts';
import { findHubVisibility } from '../../hub-hidden.helpers';
import {
  findLineupForSync,
  type LineupSyncRow,
} from '../subject-discussion/lineup-discussion.queries';
import {
  findPollForSync,
  type PollSyncRow,
} from '../subject-discussion/poll-discussion.queries';
import { findBinding, type ForumDiscordDb } from './hub-forum-discord.queries';

/** The hub fact a planning-path rule reads. */
export interface HubAllowsPost {
  hubAllowsPost: boolean;
}

/** No hub, or an active, visible hub with no bound forum. */
export async function hubAllowsPlanningPost(
  db: ForumDiscordDb,
  guildId: number | null,
): Promise<boolean> {
  if (guildId === null) return true;
  const hub = await findHubVisibility(db, guildId);
  if (!hub || hub.hiddenAt !== null || hub.status !== 'active') return false;
  return (await findBinding(db, guildId)) === null;
}

/** The SQL twin of {@link hubAllowsPlanningPost} for a `guild_id` column. */
export function hubAllowsPlanningPostSql(guildId: AnyPgColumn): SQL<boolean> {
  const b = schema.hubForumDiscordBindings;
  const g = schema.guilds;
  const unbound = sql`not exists (select 1 from ${b} where ${b.guildId} = ${guildId})`;
  const visible = sql`exists (select 1 from ${g} where ${g.id} = ${guildId} and ${g.hiddenAt} is null and ${g.status} = 'active')`;
  return sql<boolean>`(${guildId} is null or (${unbound} and ${visible}))`;
}

/** `findPollForSync` plus the hub fact; null once the poll is gone. */
export async function findPlanningPoll(
  db: ForumDiscordDb,
  matchId: number,
): Promise<(PollSyncRow & HubAllowsPost) | null> {
  const poll = await findPollForSync(db, matchId);
  if (!poll) return null;
  const hubAllowsPost = await hubAllowsPlanningPost(db, poll.guildId);
  return { ...poll, hubAllowsPost };
}

/** `findLineupForSync` plus the hub fact; null once the lineup is gone. */
export async function findPlanningLineup(
  db: ForumDiscordDb,
  lineupId: number,
): Promise<(LineupSyncRow & HubAllowsPost) | null> {
  const lineup = await findLineupForSync(db, lineupId);
  if (!lineup) return null;
  const hubAllowsPost = await hubAllowsPlanningPost(db, lineup.guildId);
  return { ...lineup, hubAllowsPost };
}

/**
 * F3: a live post closed early (locked, or due). Its subject may be back on
 * the fallback, so the caller re-derives it before using it: the same row
 * reopens instead of a second one being made.
 */
export function planningPostClosed(
  post: EventPlanningPostSelect,
  now: Date,
): boolean {
  if (post.discordLockedAt !== null) return true;
  return post.closesAt !== null && post.closesAt <= now;
}
