/**
 * ROK-2390 — the Discord `@event` listener: which messages it ignores before
 * any DB work, hub vs non-hub resolution handed to the core service, the
 * quiet author replies, and the mention fan-out of a sent ping.
 */
import type { Message } from 'discord.js';
import type { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import {
  cooldownReply,
  NOBODY_TEXT,
  pingPrefix,
  POLL_NOBODY_TEXT,
} from '../roster-ping/roster-ping.copy';
import type { EventRosterPingService } from '../roster-ping/roster-ping.service';
import { EventRosterPingDiscordListener } from './event-roster-ping.listener';
import {
  findLinkedAuthor,
  livePollRosterPost,
  liveRosterPost,
  resolveRosterThread,
} from './event-roster-ping.thread.queries';
import type { EventRosterRoleService } from './event-roster-role.service';
import type { HubForumDiscordOutboundGateway } from './hub-forum-discord-outbound.discord';
import { resolvePingThread } from './hub-forum-discord-signup-pings.target';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('./event-roster-ping.thread.queries');
jest.mock('./hub-forum-discord-signup-pings.target');

const BOT = 'bot-1';
const pings = { request: jest.fn() };
const outbound = { isOnline: jest.fn(), mention: jest.fn() };
const client = { getClient: () => ({ user: { id: BOT } }) };
const ROLE = '900';
const role = { roleId: jest.fn() };

function build(): EventRosterPingDiscordListener {
  return new EventRosterPingDiscordListener(
    client as unknown as DiscordBotClientService,
    {} as ForumDiscordDb,
    pings as unknown as EventRosterPingService,
    outbound as unknown as HubForumDiscordOutboundGateway,
    role as unknown as EventRosterRoleService,
  );
}

interface FakeOpts {
  content?: string;
  webhookId?: string | null;
  authorId?: string;
  thread?: boolean;
  roleIds?: string[];
}

function message(o: FakeOpts = {}): { msg: Message; reply: jest.Mock } {
  const reply = jest.fn().mockResolvedValue(undefined);
  const fake = {
    guildId: 'g1',
    channelId: 'dthread-9',
    channel: { isThread: () => o.thread ?? true },
    webhookId: o.webhookId ?? null,
    author: { id: o.authorId ?? 'u-7', globalName: 'Gal', username: 'gal' },
    member: { displayName: 'Gally' },
    content: o.content ?? 'heads up @event',
    mentions: { roles: new Set(o.roleIds ?? []) },
    reply,
  };
  return { msg: fake as unknown as Message, reply };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(resolveRosterThread).mockResolvedValue({ eventId: 42 });
  jest.mocked(findLinkedAuthor).mockResolvedValue(null);
  pings.request.mockResolvedValue({ status: 'sent', pinged: 2 });
  outbound.isOnline.mockReturnValue(true);
  outbound.mention.mockResolvedValue('m1');
  role.roleId.mockResolvedValue(ROLE);
});

describe('ROK-2390 — messages skipped before any DB work', () => {
  it.each<[string, FakeOpts]>([
    ['a webhook message (the web reply copy)', { webhookId: 'wh-1' }],
    ['our own bot', { authorId: BOT }],
    ['a non-thread channel', { thread: false }],
    ['a message without @event', { content: 'see you at eight' }],
  ])('skips %s', async (_label, opts) => {
    await build().handleMessage(message(opts).msg);
    expect(resolveRosterThread).not.toHaveBeenCalled();
    expect(pings.request).not.toHaveBeenCalled();
  });
});

describe('ROK-2390 — resolution and author', () => {
  it('hands the resolved event (hub or non-hub post) to the core service', async () => {
    await build().handleMessage(message().msg);
    expect(resolveRosterThread).toHaveBeenCalledWith({}, 'dthread-9');
    expect(pings.request).toHaveBeenCalledWith({
      eventId: 42,
      body: 'heads up @event',
      author: { userId: null, discordId: 'u-7', name: 'Gally' },
    });
  });

  it('prefers the linked RL account for the author', async () => {
    jest.mocked(findLinkedAuthor).mockResolvedValue({ id: 5, name: 'Ana' });
    await build().handleMessage(message().msg);
    expect(pings.request).toHaveBeenCalledWith(
      expect.objectContaining({
        author: { userId: 5, discordId: 'u-7', name: 'Ana' },
      }),
    );
  });

  it('ignores a post that discusses no event', async () => {
    jest.mocked(resolveRosterThread).mockResolvedValue(null);
    await build().handleMessage(message().msg);
    expect(pings.request).not.toHaveBeenCalled();
  });
});

describe('ROK-2390 — quiet replies to the author', () => {
  it.each([
    [{ status: 'cooldown', retryInSec: 240 }, cooldownReply(240)],
    [{ status: 'nobody' }, NOBODY_TEXT],
  ])('%j → a reply that pings nobody', async (outcome, text) => {
    pings.request.mockResolvedValue(outcome);
    const { msg, reply } = message();
    await build().handleMessage(msg);
    expect(reply).toHaveBeenCalledWith({
      content: text,
      allowedMentions: { parse: [], repliedUser: false },
      failIfNotExists: false,
    });
  });

  it.each([{ status: 'sent', pinged: 2 }, { status: 'not_signed_up' }, null])(
    '%j → no reply',
    async (outcome) => {
      pings.request.mockResolvedValue(outcome);
      const { msg, reply } = message();
      await build().handleMessage(msg);
      expect(reply).not.toHaveBeenCalled();
    },
  );
});

describe('ROK-2390 — ROSTER_PING_SENT → mentions in the event post', () => {
  const sent = { eventId: 42, authorName: 'Ana', discordIds: ['111', '222'] };
  const ref = {
    kind: 'planning' as const,
    eventId: 42,
    endsAt: new Date(),
    cancelled: false,
    post: { id: 3, discordThreadId: 'dt-3', locked: false, closesAt: null },
  };

  it('mentions every id under the roster prefix', async () => {
    jest.mocked(resolvePingThread).mockResolvedValue(ref);
    jest.mocked(liveRosterPost).mockResolvedValue('dt-3');
    await build().onSent(sent);
    expect(outbound.mention).toHaveBeenCalledWith(
      'dt-3',
      `${pingPrefix('Ana')} <@111> <@222>`,
      ['111', '222'],
    );
  });

  it('sends nothing when the bot is offline or the post is closed', async () => {
    jest.mocked(resolvePingThread).mockResolvedValue(ref);
    outbound.isOnline.mockReturnValue(false);
    await build().onSent(sent);
    outbound.isOnline.mockReturnValue(true);
    jest.mocked(liveRosterPost).mockResolvedValue(null);
    await build().onSent(sent);
    expect(outbound.mention).not.toHaveBeenCalled();
  });
});

describe('ROK-2393 — a mention of the empty `event` role counts as @event', () => {
  it('hands the role form to the core service as the plain token', async () => {
    const content = `<@&${ROLE}> start moved`;
    await build().handleMessage(message({ content, roleIds: [ROLE] }).msg);
    expect(pings.request).toHaveBeenCalledWith({
      eventId: 42,
      body: ' @event  start moved',
      author: { userId: null, discordId: 'u-7', name: 'Gally' },
    });
  });

  it('a cooldown on the role form gets the same quiet reply', async () => {
    pings.request.mockResolvedValue({ status: 'cooldown', retryInSec: 60 });
    const { msg, reply } = message({ content: `<@&${ROLE}>`, roleIds: [ROLE] });
    await build().handleMessage(msg);
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: cooldownReply(60) }),
    );
  });

  it.each<[string, FakeOpts, string | null]>([
    ['another role', { content: '<@&555> hi', roleIds: ['555'] }, ROLE],
    [
      'the role id only as text (not a mention)',
      { content: `<@&${ROLE}>` },
      ROLE,
    ],
    [
      'the role form while no role is provisioned',
      { content: `<@&${ROLE}>`, roleIds: [ROLE] },
      null,
    ],
  ])('ignores %s', async (_label, opts, roleId) => {
    role.roleId.mockResolvedValue(roleId);
    await build().handleMessage(message(opts).msg);
    expect(resolveRosterThread).not.toHaveBeenCalled();
    expect(pings.request).not.toHaveBeenCalled();
  });

  it('keeps plain-text @event working without a role', async () => {
    role.roleId.mockResolvedValue(null);
    await build().handleMessage(message().msg);
    expect(pings.request).toHaveBeenCalledWith(
      expect.objectContaining({ body: 'heads up @event' }),
    );
  });
});

describe('@event in a scheduling poll post', () => {
  beforeEach(() => {
    jest.mocked(resolveRosterThread).mockResolvedValue({ matchId: 8 });
  });

  it('hands the poll to the core service', async () => {
    await build().handleMessage(message().msg);
    expect(pings.request).toHaveBeenCalledWith({
      matchId: 8,
      body: 'heads up @event',
      author: { userId: null, discordId: 'u-7', name: 'Gally' },
    });
  });

  it('nobody else in the poll → the poll wording', async () => {
    pings.request.mockResolvedValue({ status: 'nobody' });
    const { msg, reply } = message();
    await build().handleMessage(msg);
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: POLL_NOBODY_TEXT }),
    );
  });

  it("a sent ping mentions into the poll's own post", async () => {
    jest.mocked(livePollRosterPost).mockResolvedValue('dt-poll');
    const sent = { matchId: 8, authorName: 'Ana', discordIds: ['111'] };
    await build().onSent(sent);
    expect(livePollRosterPost).toHaveBeenCalledWith({}, 8);
    expect(resolvePingThread).not.toHaveBeenCalled();
    expect(outbound.mention).toHaveBeenCalledWith(
      'dt-poll',
      `${pingPrefix('Ana')} <@111>`,
      ['111'],
    );
  });
});
