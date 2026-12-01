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
} from '../roster-ping/roster-ping.copy';
import type { EventRosterPingService } from '../roster-ping/roster-ping.service';
import { EventRosterPingDiscordListener } from './event-roster-ping.listener';
import {
  findLinkedAuthor,
  liveRosterPost,
  resolveRosterThread,
} from './event-roster-ping.thread.queries';
import type { HubForumDiscordOutboundGateway } from './hub-forum-discord-outbound.discord';
import { resolvePingThread } from './hub-forum-discord-signup-pings.target';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('./event-roster-ping.thread.queries');
jest.mock('./hub-forum-discord-signup-pings.target');

const BOT = 'bot-1';
const pings = { request: jest.fn() };
const outbound = { isOnline: jest.fn(), mention: jest.fn() };
const client = { getClient: () => ({ user: { id: BOT } }) };

function build(): EventRosterPingDiscordListener {
  return new EventRosterPingDiscordListener(
    client as unknown as DiscordBotClientService,
    {} as ForumDiscordDb,
    pings as unknown as EventRosterPingService,
    outbound as unknown as HubForumDiscordOutboundGateway,
  );
}

interface FakeOpts {
  content?: string;
  webhookId?: string | null;
  authorId?: string;
  thread?: boolean;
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
    post: { id: 3, discordThreadId: 'dt-3', locked: false },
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
