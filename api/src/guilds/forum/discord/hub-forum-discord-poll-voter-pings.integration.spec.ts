/**
 * ROK-2272 S10 (R5) — poll voter pings against a real database. A voter's
 * first committed vote pings them once (`🗳 <@id> voted`, allowedMentions =
 * that one user) into the poll's Discord post: the hub thread's post for a
 * hub poll, the registry post for a non-hub poll. A re-vote never pings
 * again, a second voter gets their own ping, a cleared tap pings nothing.
 * The service is driven directly (listener routing is unit-tested); every
 * poll has a real match in `scheduling` and real vote rows.
 * ROK-2295 lane C: the line lists the voter's `yes` slots and a later
 * refresh edits it in place (a `no` slot is never listed).
 * ROK-2466: past the hour, the refresh posts a new line with the change.
 */
import { randomBytes } from 'crypto';
import { eq } from 'drizzle-orm';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import type { PollVotedPayload } from '../../../lineups/lineup-events.constants';
import { link, newHub } from '../../posts/hub-posts.test-fixtures';
import {
  as,
  bootDiscussion,
  outcome,
  resetThrottles,
  type DiscussionCtx,
} from '../event-discussion/event-discussion.test-fixtures';
import { PollDiscussionReplyThrottleGuard } from '../subject-discussion/poll-discussion-throttle.guard';
import { EventPlanningForumResolver } from './event-planning-forum.resolver';
import { EventPlanningPostsGateway } from './event-planning-posts.discord';
import {
  stubOutbound,
  type FakeOutbound,
} from './hub-forum-discord-outbound.test-fixtures';
import { HubForumDiscordPollVoterPings } from './hub-forum-discord-poll-voter-pings.service';
import { PollVoterLines } from './poll-voter-lines.refresh';
import {
  FAKE_DISCORD_GUILD,
  snowflake,
  stubForumGateway,
  type FakeDiscord,
} from './hub-forum-discord.test-fixtures';

const HOUR = 3_600_000;
let ctx: DiscussionCtx;
let out: FakeOutbound;
let fake: FakeDiscord;
let pings: HubForumDiscordPollVoterPings;
/** Real (numeric) Discord ids for the two voters, unique per run. */
const discordIds = { signed: '', bench: '' };

const app = () => ctx.posts.testApp.app;
const db = () => ctx.posts.testApp.db;
const numericId = () => `9${BigInt(`0x${randomBytes(7).toString('hex')}`)}`;

beforeAll(async () => {
  ctx = await bootDiscussion('hfdvote');
  pings = app().get(HubForumDiscordPollVoterPings);
  for (const who of ['signed', 'bench'] as const) {
    discordIds[who] = numericId();
    await db()
      .update(schema.users)
      .set({ discordId: discordIds[who] })
      .where(eq(schema.users.id, ctx.ids[who]));
  }
});

beforeEach(() => {
  resetThrottles(ctx);
  app().get(PollDiscussionReplyThrottleGuard, { strict: false }).reset();
  fake = stubForumGateway(ctx.posts.testApp);
  out = stubOutbound(ctx.posts.testApp);
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** A public poll (match in `scheduling`, one slot) that `voters` voted on. */
async function newPoll(guildId: number | null, voters: number[]) {
  const [l] = nonEmpty(
    await db()
      .insert(schema.communityLineups)
      .values({
        title: `S10 vote ${randomBytes(4).toString('hex')}`,
        phaseDurationOverride: { standalone: true },
        status: 'decided',
        visibility: 'public',
        createdBy: ctx.ids.admin,
        guildId,
        publicSlug: randomBytes(8).toString('hex'),
      })
      .returning(),
    'lineup',
  );
  const [m] = nonEmpty(
    await db()
      .insert(schema.communityLineupMatches)
      .values({
        lineupId: l.id,
        gameId: ctx.posts.testApp.seed.game.id,
        status: 'scheduling',
      })
      .returning(),
    'match',
  );
  const [slot] = nonEmpty(
    await db()
      .insert(schema.communityLineupScheduleSlots)
      .values({
        matchId: m.id,
        proposedTime: new Date(Date.now() + 24 * HOUR),
        suggestedBy: 'system',
      })
      .returning(),
    'slot',
  );
  for (const userId of voters) {
    await db()
      .insert(schema.communityLineupScheduleVotes)
      .values({ slotId: slot.id, userId });
  }
  return { lineupId: l.id, matchId: m.id, slotAt: slot.proposedTime };
}

const voteBy = (
  poll: { lineupId: number; matchId: number },
  userId: number,
  stance: PollVotedPayload['stance'] = 'yes',
): PollVotedPayload => ({
  lineupId: poll.lineupId,
  matchId: poll.matchId,
  userId,
  stance,
});

/** `<t:…:f>` of one slot, as the embed and the voted line print it. */
const ts = (at: Date) => `<t:${Math.floor(at.getTime() / 1000)}:f>`;
const pingLine = (id: string, ...at: Date[]) =>
  `\u{1F5F3} <@${id}> voted: ${at.map(ts).join(', ')}`;

/** One more slot on the match that `userId` answers with `stance`. */
async function answerSlot(
  matchId: number,
  userId: number,
  hoursAhead: number,
  stance: 'yes' | 'no',
): Promise<Date> {
  const [slot] = nonEmpty(
    await db()
      .insert(schema.communityLineupScheduleSlots)
      .values({
        matchId,
        proposedTime: new Date(Date.now() + hoursAhead * HOUR),
        suggestedBy: 'user',
      })
      .returning(),
    'extra slot',
  );
  await db()
    .insert(schema.communityLineupScheduleVotes)
    .values({ slotId: slot.id, userId, stance });
  return slot.proposedTime;
}

/** Every mention so far as [discordThreadId, content, userIds]. */
const mentions = () => out.spies.mention.mock.calls;

describe('ROK-2272 S10 voter pings — hub poll', () => {
  async function hubPollWithPost() {
    const guildId = await newHub(ctx.posts);
    await link(ctx.posts, guildId, ctx.ids.signed);
    const poll = await newPoll(guildId, [ctx.ids.signed, ctx.ids.bench]);
    const res = await ctx.posts.testApp.request
      .put(`/guilds/${guildId}/forum-discord`)
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({ mode: 'create', ack: true });
    expect(res.status).toBe(200);
    const open = await as(
      ctx,
      'signed',
      'get',
      `/scheduling-polls/${poll.matchId}/discussion`,
    );
    expect(outcome(open)).toEqual({ status: 200, message: undefined });
    return poll;
  }

  it('first vote creates the post and pings once; re-vote none; second voter one', async () => {
    const poll = await hubPollWithPost();
    expect(await pings.hubVote(voteBy(poll, ctx.ids.signed))).toBe('pinged');
    expect(out.spies.createPost).toHaveBeenCalledTimes(1);
    expect(mentions()).toHaveLength(1);
    const [[thread, line, users]] = nonEmpty(mentions(), 'mention');
    expect([line, users]).toEqual([
      pingLine(discordIds.signed, poll.slotAt),
      [discordIds.signed],
    ]);

    expect(await pings.hubVote(voteBy(poll, ctx.ids.signed, 'no'))).toBe(
      'already',
    );
    expect(mentions()).toHaveLength(1);

    expect(await pings.hubVote(voteBy(poll, ctx.ids.bench))).toBe('pinged');
    expect(mentions()).toHaveLength(2);
    expect(mentions()[1]).toEqual([
      thread,
      pingLine(discordIds.bench, poll.slotAt),
      [discordIds.bench],
    ]);
    expect(out.spies.createPost).toHaveBeenCalledTimes(1);
  });

  it('a cleared tap creates the post (S8) but pings nobody', async () => {
    const poll = await hubPollWithPost();
    const r = await pings.hubVote(voteBy(poll, ctx.ids.signed, null));
    expect(r).toBe('cleared');
    expect(out.spies.createPost).toHaveBeenCalledTimes(1);
    expect(mentions()).toHaveLength(0);
  });
});

describe('ROK-2272 S10 voter pings — non-hub poll (registry post)', () => {
  let createPost: jest.SpyInstance;
  let forumId: number;

  beforeEach(async () => {
    const gw = app().get(EventPlanningPostsGateway);
    jest.spyOn(gw, 'isOnline').mockReturnValue(true);
    jest.spyOn(gw, 'renameThread').mockResolvedValue('ok');
    createPost = jest
      .spyOn(gw, 'createPost')
      .mockImplementation(() => Promise.resolve(snowflake()));
    const channelId = fake.put({ tags: [] }).id;
    const [f] = nonEmpty(
      await db()
        .insert(schema.hubForumDiscordForums)
        .values({ discordGuildId: FAKE_DISCORD_GUILD, channelId })
        .returning(),
      'forum',
    );
    forumId = f.id;
    const forum = { forumId: f.id, channelId, managed: true, webhookId: null };
    jest
      .spyOn(app().get(EventPlanningForumResolver), 'resolve')
      .mockResolvedValue({ forum, candidates: [], warning: null });
  });

  async function postRow(matchId: number) {
    const p = schema.eventPlanningPosts;
    const all = await db().select().from(p).where(eq(p.subjectId, matchId));
    const row = nonEmpty(
      all.filter((r) => r.subjectKind === 'poll'),
      'registry post',
    )[0];
    expect(all.filter((r) => r.subjectKind === 'poll')).toHaveLength(1);
    return row;
  }

  it('first vote creates the post and pings once; re-vote none; second voter one', async () => {
    const poll = await newPoll(null, [ctx.ids.signed, ctx.ids.bench]);
    expect(await pings.planningVote(voteBy(poll, ctx.ids.signed))).toBe(
      'pinged',
    );
    expect(createPost).toHaveBeenCalledTimes(1);
    const row = await postRow(poll.matchId);
    expect(mentions()).toEqual([
      [
        row.discordThreadId,
        pingLine(discordIds.signed, poll.slotAt),
        [discordIds.signed],
      ],
    ]);

    expect(await pings.planningVote(voteBy(poll, ctx.ids.signed))).toBe(
      'already',
    );
    expect(await pings.planningVote(voteBy(poll, ctx.ids.bench))).toBe(
      'pinged',
    );
    expect(mentions()).toHaveLength(2);
    expect(mentions()[1]).toEqual([
      row.discordThreadId,
      pingLine(discordIds.bench, poll.slotAt),
      [discordIds.bench],
    ]);
    expect(createPost).toHaveBeenCalledTimes(1);
  });

  it('ROK-2295: a later yes is added to the line in place; a no is never listed', async () => {
    const poll = await newPoll(null, [ctx.ids.signed]);
    expect(await pings.planningVote(voteBy(poll, ctx.ids.signed))).toBe(
      'pinged',
    );
    const row = await postRow(poll.matchId);
    const [sent] = nonEmpty(out.spies.mention.mock.results, 'sent line');
    const messageId = await sent.value;
    const later = await answerSlot(poll.matchId, ctx.ids.signed, 48, 'yes');
    await answerSlot(poll.matchId, ctx.ids.signed, 72, 'no');
    const voterLines = app().get(PollVoterLines);
    await voterLines.refreshVoterLines(poll.matchId, row.discordThreadId);
    expect(out.spies.editBotMessage.mock.calls).toEqual([
      [
        row.discordThreadId,
        messageId,
        pingLine(discordIds.signed, poll.slotAt, later),
      ],
    ]);
    await voterLines.refreshVoterLines(poll.matchId, row.discordThreadId);
    expect(out.spies.editBotMessage).toHaveBeenCalledTimes(1);
    expect(mentions()).toHaveLength(1);
  });

  it('ROK-2466: past the hour a change posts a new line; a removed voter only gets an edit', async () => {
    const poll = await newPoll(null, [ctx.ids.signed]);
    const members = schema.communityLineupMatchMembers;
    await db().insert(members).values({
      matchId: poll.matchId,
      userId: ctx.ids.signed,
      source: 'voted',
    });
    await pings.planningVote(voteBy(poll, ctx.ids.signed));
    const { discordThreadId: post } = await postRow(poll.matchId);
    const voterLines = app().get(PollVoterLines);

    expect(await voterLines.ageLines(post, 2 * HOUR)).toBe(1);
    const later = await answerSlot(poll.matchId, ctx.ids.signed, 48, 'yes');
    await voterLines.refreshVoterLines(poll.matchId, post);
    const head = `\u{1F5F3} <@${discordIds.signed}> voted:`;
    expect(mentions().slice(1)).toEqual([
      [post, `${head} added ${ts(later)}`, []],
    ]);
    expect(out.spies.editBotMessage).not.toHaveBeenCalled();

    await voterLines.ageLines(post, 2 * HOUR);
    await db()
      .delete(schema.communityLineupScheduleVotes)
      .where(eq(schema.communityLineupScheduleVotes.userId, ctx.ids.signed));
    await db().delete(members).where(eq(members.matchId, poll.matchId));
    await voterLines.refreshVoterLines(poll.matchId, post);
    expect(mentions()).toHaveLength(2);
    expect(out.spies.editBotMessage).toHaveBeenCalledTimes(1);
  });

  it('a cleared tap creates no post and pings nobody', async () => {
    const poll = await newPoll(null, [ctx.ids.signed]);
    const r = await pings.planningVote(voteBy(poll, ctx.ids.signed, null));
    expect(r).toBe('cleared');
    expect(createPost).not.toHaveBeenCalled();
    expect(mentions()).toHaveLength(0);
  });

  it('a bound hub poll never reaches the registry arm (arms are disjoint)', async () => {
    const guildId = await newHub(ctx.posts);
    // ROK-2419: only a BOUND hub keeps its poll off the registry arm.
    const at = new Date();
    await db()
      .insert(schema.hubForumDiscordBindings)
      .values({ guildId, forumId, tagId: null, ackAt: at, boundAt: at });
    const poll = await newPoll(guildId, [ctx.ids.signed]);
    const r = await pings.planningVote(voteBy(poll, ctx.ids.signed));
    expect(r).toBe('no-post');
    expect(createPost).not.toHaveBeenCalled();
    expect(mentions()).toHaveLength(0);
  });
});
