/**
 * ROK-2419 F4 — hub post → unbind → fallback → rebind: a post-making op
 * releases the subject's old-binding link so a FRESH hub post is made;
 * everything else about the old post stays `stale`.
 */
import * as reads from './hub-forum-discord-event-outbound.queries';
import * as linkReads from './hub-forum-discord-links.queries';
import { jobBornAt } from './hub-forum-discord-rebind';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('./hub-forum-discord-event-outbound.queries', () => ({
  syncBornAt: jest.fn(),
}));
jest.mock('./hub-forum-discord-links.queries', () => ({
  ...jest.requireActual<object>('./hub-forum-discord-links.queries'),
  findThreadLink: jest.fn(),
}));

const BOUND_AT = new Date('2026-12-07T10:00:00Z');
const OLD = new Date('2026-12-01T10:00:00Z');
const NOW = new Date('2026-12-07T12:00:00Z');
const bound = { binding: { boundAt: BOUND_AT } };

type Subject = { eventId: number | null; matchId: number | null };

/** A db whose thread select resolves `thread`; records link deletes. */
function fakeDb(thread: Subject | null) {
  const row = thread ? [{ lineupId: null, ...thread }] : [];
  const chain = {
    from: () => chain,
    where: () => chain,
    limit: () => Promise.resolve(row),
  };
  const deleted = jest.fn().mockResolvedValue(undefined);
  const db = {
    select: () => chain,
    delete: () => ({ where: deleted }),
  } as unknown as ForumDiscordDb;
  return { db, deleted };
}

function oldLink(over: Partial<linkReads.ForumLink> = {}): linkReads.ForumLink {
  const base = { id: 11, discordMessageId: 'starter-1', createdAt: OLD };
  return { ...base, ...over } as unknown as linkReads.ForumLink;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(reads.syncBornAt).mockResolvedValue(OLD);
  jest.mocked(linkReads.findThreadLink).mockResolvedValue(oldLink());
});

describe('jobBornAt (ROK-2419 F4)', () => {
  it('a poll post made before the rebind is released: born now, fresh post', async () => {
    const { db, deleted } = fakeDb({ eventId: null, matchId: 7 });
    const change = { threadId: 5, op: 'thread.created' as const };
    expect(await jobBornAt(db, change, bound, NOW)).toEqual(NOW);
    expect(deleted).toHaveBeenCalledTimes(1);
  });

  it('an event reply after the rebind also releases the old post link', async () => {
    const { db, deleted } = fakeDb({ eventId: 42, matchId: null });
    const change = { threadId: 5, op: 'reply.created' as const };
    expect(await jobBornAt(db, change, bound, NOW)).toEqual(NOW);
    expect(deleted).toHaveBeenCalledTimes(1);
  });

  it.each(['thread.updated', 'thread.deleted', 'reply.updated'] as const)(
    '%s of the old post stays stale (never driven, D9)',
    async (op) => {
      const { db, deleted } = fakeDb({ eventId: null, matchId: 7 });
      expect(await jobBornAt(db, { threadId: 5, op }, bound, NOW)).toEqual(OLD);
      expect(deleted).not.toHaveBeenCalled();
    },
  );

  it('a plain hub thread (no subject) is never released (R8)', async () => {
    const { db, deleted } = fakeDb({ eventId: null, matchId: null });
    const change = { threadId: 5, op: 'thread.created' as const };
    expect(await jobBornAt(db, change, bound, NOW)).toEqual(OLD);
    expect(deleted).not.toHaveBeenCalled();
  });

  it('an unsent claim is left for the S6 re-send', async () => {
    const { db, deleted } = fakeDb({ eventId: null, matchId: 7 });
    const unsent = linkReads.unsentId('thread', 5);
    jest
      .mocked(linkReads.findThreadLink)
      .mockResolvedValue(oldLink({ discordMessageId: unsent }));
    const change = { threadId: 5, op: 'thread.created' as const };
    expect(await jobBornAt(db, change, bound, NOW)).toEqual(OLD);
    expect(deleted).not.toHaveBeenCalled();
  });

  it('a link already in the current binding is untouched', async () => {
    jest.mocked(reads.syncBornAt).mockResolvedValue(NOW);
    const { db, deleted } = fakeDb({ eventId: null, matchId: 7 });
    const change = { threadId: 5, op: 'thread.created' as const };
    expect(await jobBornAt(db, change, bound, NOW)).toEqual(NOW);
    expect(deleted).not.toHaveBeenCalled();
  });
});
