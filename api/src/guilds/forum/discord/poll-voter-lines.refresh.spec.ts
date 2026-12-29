/**
 * ROK-2295 lane C — `PollVoterLines`: a stored voted line is edited in
 * place only when the voter's slots changed; a vanished message drops its
 * hash field; a post with no hash (lines sent before this story) is left
 * alone; nothing here ever throws into the poll-card job.
 * ROK-2466 — more than an hour after it was posted, a line stays as it is
 * and the change goes out as a new line listing only what changed.
 */
import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import type { HubForumDiscordOutboundGateway } from './hub-forum-discord-outbound.discord';
import { voterLinesKey } from './hub-forum-discord-poll-voter-pings';
import type { ForumDiscordDb } from './hub-forum-discord.queries';
import { PollVoterLines } from './poll-voter-lines.refresh';

const POST = 'd-post-1';
const KEY = voterLinesKey(POST);
const A = '2026-11-23T18:00:00.000Z';
const B = '2026-11-24T18:00:00.000Z';
const t = (iso: string) => `<t:${Date.parse(iso) / 1000}:f>`;

/** Reads: the joined `yes` votes (`rows`) and the membership probe. */
function fakeDb(rows: { userId: number; at: Date }[], isMember: boolean) {
  const chain = {
    select: () => chain,
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    orderBy: () => Promise.resolve([...rows]),
    limit: () => Promise.resolve(isMember ? [{ id: 1 }] : []),
  };
  return chain;
}

function fakeRedis(hash: Record<string, string> = {}) {
  const store = new Map<string, Record<string, string>>([[KEY, { ...hash }]]);
  const claims = new Set<string>();
  return {
    store,
    set: jest.fn((k: string) => {
      if (claims.has(k)) return Promise.resolve(null);
      claims.add(k);
      return Promise.resolve('OK');
    }),
    del: jest.fn((k: string) => Promise.resolve(claims.delete(k) ? 1 : 0)),
    hgetall: jest.fn((k: string) => Promise.resolve(store.get(k) ?? {})),
    hget: jest.fn((k: string, f: string) =>
      Promise.resolve(store.get(k)?.[f] ?? null),
    ),
    hset: jest.fn((k: string, f: Record<string, string>) => {
      store.set(k, { ...(store.get(k) ?? {}), ...f });
      return Promise.resolve(1);
    }),
    hdel: jest.fn((k: string, field: string) => {
      const rest = { ...(store.get(k) ?? {}) };
      delete rest[field];
      store.set(k, rest);
      return Promise.resolve(1);
    }),
    expire: jest.fn().mockResolvedValue(1),
  };
}

const stored = (slots: string[], messageId = 'line-1') =>
  JSON.stringify({ messageId, discordId: '99', slots });

function setup(
  rows: { userId: number; at: Date }[],
  hash = {},
  isMember = true,
) {
  const gateway = {
    isOnline: jest.fn().mockReturnValue(true),
    editBotMessage: jest.fn().mockResolvedValue('ok'),
    mention: jest.fn().mockResolvedValue('line-next'),
  };
  const redis = fakeRedis(hash);
  const lines = new PollVoterLines(
    fakeDb(rows, isMember) as unknown as ForumDiscordDb,
    gateway as unknown as HubForumDiscordOutboundGateway,
    redis as unknown as Redis,
  );
  return { lines, gateway, redis };
}

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('PollVoterLines.refreshVoterLines', () => {
  it('changed slots ⇒ exactly one in-place edit, and the new slots are stored', async () => {
    const rows = [
      { userId: 11, at: new Date(A) },
      { userId: 11, at: new Date(B) },
    ];
    const { lines, gateway, redis } = setup(rows, { '11': stored([A]) });
    await lines.refreshVoterLines(7, POST);
    expect(gateway.editBotMessage).toHaveBeenCalledTimes(1);
    expect(gateway.editBotMessage).toHaveBeenCalledWith(
      POST,
      'line-1',
      `\u{1F5F3} <@99> voted: ${t(A)}, ${t(B)}`,
    );
    expect(redis.store.get(KEY)?.['11']).toBe(stored([A, B]));
  });

  it('unchanged slots ⇒ no edit', async () => {
    const rows = [{ userId: 11, at: new Date(A) }];
    const { lines, gateway } = setup(rows, { '11': stored([A]) });
    await lines.refreshVoterLines(7, POST);
    expect(gateway.editBotMessage).not.toHaveBeenCalled();
  });

  it('every slot withdrawn ⇒ the line says "no times right now"', async () => {
    const { lines, gateway } = setup([], { '11': stored([A]) });
    await lines.refreshVoterLines(7, POST);
    expect(gateway.editBotMessage).toHaveBeenCalledWith(
      POST,
      'line-1',
      '\u{1F5F3} <@99> voted: no times right now',
    );
  });

  it('a vanished message (gone) drops that voter’s hash field', async () => {
    const { lines, gateway, redis } = setup([], { '11': stored([A]) });
    gateway.editBotMessage.mockResolvedValue('gone');
    await lines.refreshVoterLines(7, POST);
    expect(redis.hdel).toHaveBeenCalledWith(KEY, '11');
    expect(redis.store.get(KEY)).toEqual({});
  });

  it('a legacy post with no hash entry ⇒ no edit', async () => {
    const { lines, gateway } = setup([{ userId: 11, at: new Date(A) }]);
    await lines.refreshVoterLines(7, POST);
    expect(gateway.editBotMessage).not.toHaveBeenCalled();
  });

  it('one failed edit is logged; the next voter still gets theirs; never throws', async () => {
    const hash = { '11': stored([A]), '12': stored([A], 'line-2') };
    const { lines, gateway } = setup([], hash);
    gateway.editBotMessage.mockRejectedValueOnce(new Error('rate limited'));
    await expect(lines.refreshVoterLines(7, POST)).resolves.toBeUndefined();
    expect(gateway.editBotMessage).toHaveBeenCalledTimes(2);
  });

  it('bot offline ⇒ nothing read, nothing edited', async () => {
    const { lines, gateway, redis } = setup([], { '11': stored([A]) });
    gateway.isOnline.mockReturnValue(false);
    await lines.refreshVoterLines(7, POST);
    expect(redis.hgetall).not.toHaveBeenCalled();
    expect(gateway.editBotMessage).not.toHaveBeenCalled();
  });
});

describe('PollVoterLines.refreshVoterLines — after the hour (ROK-2466)', () => {
  const HOUR = 3_600_000;
  const lineAged = (ms: number, slots: string[]) =>
    JSON.stringify({
      messageId: 'line-1',
      discordId: '99',
      slots,
      postedAt: Date.now() - ms,
    });
  const row = (iso: string, userId = 11) => ({ userId, at: new Date(iso) });
  const field = (redis: ReturnType<typeof fakeRedis>): unknown =>
    JSON.parse(redis.store.get(KEY)?.['11'] ?? 'null');

  it('within the hour the line is edited, not followed', async () => {
    const hash = { '11': lineAged(HOUR - 60_000, [A]) };
    const { lines, gateway } = setup([row(A), row(B)], hash);
    await lines.refreshVoterLines(7, POST);
    expect(gateway.editBotMessage).toHaveBeenCalledTimes(1);
    expect(gateway.mention).not.toHaveBeenCalled();
  });

  it('a new date posts one new line with only that date, pinging nobody', async () => {
    const hash = { '11': lineAged(HOUR + 60_000, [A]) };
    const { lines, gateway, redis } = setup([row(A), row(B)], hash);
    await lines.refreshVoterLines(7, POST);
    expect(gateway.mention.mock.calls).toEqual([
      [POST, `\u{1F5F3} <@99> voted: added ${t(B)}`, []],
    ]);
    expect(gateway.editBotMessage).not.toHaveBeenCalled();
    expect(field(redis)).toMatchObject({
      messageId: 'line-next',
      slots: [A, B],
      base: [A],
    });
  });

  it('later changes edit the new line, still listing changes from the old one', async () => {
    const rows = [row(A), row(B)];
    const hash = { '11': lineAged(HOUR + 60_000, [A]) };
    const { lines, gateway } = setup(rows, hash);
    await lines.refreshVoterLines(7, POST);
    rows.shift();
    await lines.refreshVoterLines(7, POST);
    expect(gateway.mention).toHaveBeenCalledTimes(1);
    expect(gateway.editBotMessage.mock.calls).toEqual([
      [
        POST,
        'line-next',
        `\u{1F5F3} <@99> voted: added ${t(B)} \u00B7 removed ${t(A)}`,
      ],
    ]);
  });

  it('a member who only removed dates gets a new line', async () => {
    const hash = { '11': lineAged(HOUR + 60_000, [A]) };
    const { lines, gateway } = setup([], hash);
    await lines.refreshVoterLines(7, POST);
    expect(gateway.mention.mock.calls).toEqual([
      [POST, `\u{1F5F3} <@99> voted: removed ${t(A)}`, []],
    ]);
  });

  it('a person an organiser removed did not vote: the old line is edited', async () => {
    const hash = { '11': lineAged(HOUR + 60_000, [A]) };
    const { lines, gateway } = setup([], hash, false);
    await lines.refreshVoterLines(7, POST);
    expect(gateway.mention).not.toHaveBeenCalled();
    expect(gateway.editBotMessage).toHaveBeenCalledTimes(1);
  });

  it('two overlapping refreshes post one new line', async () => {
    const hash = { '11': lineAged(HOUR + 60_000, [A]) };
    const { lines, gateway } = setup([row(A), row(B)], hash);
    await Promise.all([
      lines.refreshVoterLines(7, POST),
      lines.refreshVoterLines(7, POST),
    ]);
    expect(gateway.mention).toHaveBeenCalledTimes(1);
  });

  it('an edit that finishes after the line was followed up keeps the new line', async () => {
    const hash = { '11': lineAged(HOUR - 60_000, [A]) };
    const { lines, gateway, redis } = setup([row(A), row(B)], hash);
    const next = { messageId: 'line-next', discordId: '99', slots: [A, B] };
    gateway.editBotMessage.mockImplementation(async () => {
      await redis.hset(KEY, { '11': JSON.stringify(next) });
      return 'ok';
    });
    await lines.refreshVoterLines(7, POST);
    expect(field(redis)).toEqual(next);
  });

  it('a refresh holding a line already followed up sends nothing', async () => {
    const old = lineAged(HOUR + 60_000, [A]);
    const next = { messageId: 'line-next', discordId: '99', slots: [A, B] };
    const hash = { '11': JSON.stringify(next) };
    const { lines, gateway, redis } = setup([row(A), row(B)], hash);
    redis.hgetall.mockResolvedValueOnce({ '11': old });
    await lines.refreshVoterLines(7, POST);
    expect(gateway.mention).not.toHaveBeenCalled();
    expect(field(redis)).toEqual(next);
  });

  it('a change made during the send lands on the new line', async () => {
    const rows = [row(A), row(B)];
    const hash = { '11': lineAged(HOUR + 60_000, [A]) };
    const { lines, gateway } = setup(rows, hash);
    gateway.mention.mockImplementation(() => {
      rows.pop();
      return Promise.resolve('line-next');
    });
    await lines.refreshVoterLines(7, POST);
    expect(gateway.editBotMessage.mock.calls).toEqual([
      [POST, 'line-next', '\u{1F5F3} <@99> voted: no changes'],
    ]);
  });

  it('a failed send is retried by the next refresh', async () => {
    const hash = { '11': lineAged(HOUR + 60_000, [A]) };
    const { lines, gateway, redis } = setup([row(A), row(B)], hash);
    gateway.mention.mockRejectedValueOnce(new Error('rate limited'));
    await expect(lines.refreshVoterLines(7, POST)).resolves.toBeUndefined();
    expect(field(redis)).toMatchObject({ messageId: 'line-1', slots: [A] });
    await lines.refreshVoterLines(7, POST);
    expect(gateway.mention).toHaveBeenCalledTimes(2);
    expect(field(redis)).toMatchObject({ messageId: 'line-next' });
  });
});

describe('PollVoterLines.store', () => {
  it('writes the field and keeps the hash 30 days', async () => {
    const { lines, redis } = setup([]);
    const line = { messageId: 'm', discordId: '99', slots: [A] };
    await lines.store(POST, 11, line);
    expect(redis.store.get(KEY)?.['11']).toBe(JSON.stringify(line));
    expect(redis.expire).toHaveBeenCalledWith(KEY, 30 * 24 * 3600);
  });
});
