/**
 * ROK-2208 review W1/M1 — `bind()` and `unbind(deleteForum)` go through the
 * per-Discord-guild serializer. Deterministic: the gateway's Discord calls
 * are held on a deferred, so a second caller that is NOT serialized reaches
 * the gateway while the first is still waiting (no timing races).
 */
import { HUB_FORUM_DISCORD_DEFAULT_CHANNEL_NAME as SHARED_NAME } from '@raid-ledger/contract';
import type {
  HubForumDiscordBindingSelect,
  HubForumDiscordForumSelect,
} from '../../../drizzle/schema';
import type { GuildActor } from '../../guild-access.service';
import type { HubForumDiscordRouteResolver } from './hub-forum-discord-route';
import type {
  ForumInfo,
  HubForumDiscordGateway,
} from './hub-forum-discord.gateway';
import * as queries from './hub-forum-discord.queries';
import type { HubForumDiscordDecor } from './hub-forum-discord-decor.apply';
import { HubForumDiscordService } from './hub-forum-discord.service';
import type { EventPlanningForumResolver } from './event-planning-forum.resolver';
import type { EventPlanningBindClose } from './event-planning-posts.bind-close';
import { HubForumBindLock } from './hub-forum-discord.bind-lock';
import * as share from './hub-forum-discord.share';
import { WebhookCreateTimeoutError } from './hub-forum-discord-webhook.create';
import {
  HubForumDiscordBindJobs,
  type BindRunner,
} from './hub-forum-discord-bind-jobs';

jest.mock('./hub-forum-discord.queries');
jest.mock('./hub-forum-discord.share');
const q = jest.mocked(queries);
const s = jest.mocked(share);

const db = {} as unknown as queries.ForumDiscordDb;
const actor: GuildActor = { id: 1, role: 'admin' };
const SHARED = { ack: true, mode: 'create', target: 'shared' };

function deferred<T>() {
  let resolve: (v: T) => void = () => undefined;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Let every already-resolved mock continuation run. */
const settle = () => new Promise((r) => setImmediate(r));

function forumInfo(id: string, name = SHARED_NAME): ForumInfo {
  const base = { id, name, tags: [], missing: [], canManage: true };
  return { ...base, isPublic: true, requireTag: false };
}

/** A tiny in-memory forums + bindings store behind the mocked queries. */
function fakeStore() {
  const forums: HubForumDiscordForumSelect[] = [];
  const binds: HubForumDiscordBindingSelect[] = [];
  q.upsertForum.mockImplementation((_db, row) => {
    const hit = forums.find((f) => f.channelId === row.channelId);
    if (hit) return Promise.resolve(hit);
    const made = {
      ...row,
      id: forums.length + 1,
      webhookId: null,
      webhookTokenEnc: null,
      requireTagSet: false,
      createdAt: new Date(0),
    };
    forums.push(made);
    return Promise.resolve(made);
  });
  q.insertBinding.mockImplementation((_db, row) => {
    binds.push({ ...row, tagId: row.tagId ?? null, ackBy: row.ackBy ?? null });
    return Promise.resolve();
  });
  q.findBinding.mockImplementation((_db, guildId) => {
    const binding = binds.find((b) => b.guildId === guildId);
    const forum = forums.find((f) => f.id === binding?.forumId);
    return Promise.resolve(binding && forum ? { binding, forum } : null);
  });
  q.listForumBindings.mockImplementation((_db, forumId) =>
    Promise.resolve(
      binds
        .filter((b) => b.forumId === forumId)
        .map((b) => ({ guildId: b.guildId, tagId: b.tagId, hubName: 'Hub' })),
    ),
  );
  q.deleteBinding.mockImplementation((_db, guildId) => {
    const at = binds.findIndex((b) => b.guildId === guildId);
    if (at >= 0) binds.splice(at, 1);
    return Promise.resolve();
  });
  q.inUseChannelIds.mockResolvedValue(new Set<string>());
  return { forums, binds };
}

/** Gateway whose `createForum` / `fetchForum` wait on test-held deferreds. */
function fakeGateway(store: ReturnType<typeof fakeStore>) {
  const created = deferred<ForumInfo>();
  const gw = {
    guildId: jest.fn(() => 'g1'),
    missingToCreate: jest.fn(() => []),
    createForum: jest.fn(() => created.promise),
    listForums: jest.fn(() => store.forums.map((f) => forumInfo(f.channelId))),
    fetchForum: jest.fn((id: string) => Promise.resolve(forumInfo(id))),
    ensureWebhook: jest.fn(() => Promise.resolve('wh1')),
    cachedForum: jest.fn(() => null),
    deleteForum: jest.fn(() => Promise.resolve()),
    deleteOwnWebhooks: jest.fn(() => Promise.resolve()),
    discardCreatedForum: jest.fn(() => Promise.resolve(true)),
  };
  return { gw, created, gateway: gw as unknown as HubForumDiscordGateway };
}

/** ROK-2434: the bind hook (never throws by contract) + the sweep kick. */
function fakeBindClose() {
  return {
    closeAfterBind: jest.fn(() => Promise.resolve(0)),
    kickSweep: jest.fn(),
  };
}

function makeService(
  gateway: HubForumDiscordGateway,
  bindClose = fakeBindClose(),
) {
  const routes = { invalidate: jest.fn() };
  const resolver = routes as unknown as HubForumDiscordRouteResolver;
  const decor = {
    run: jest.fn(() => Promise.resolve('done')),
  } as unknown as HubForumDiscordDecor;
  return new HubForumDiscordService(
    db,
    gateway,
    resolver,
    decor,
    new HubForumBindLock(),
    { invalidate: jest.fn() } as unknown as EventPlanningForumResolver,
    bindClose as unknown as EventPlanningBindClose,
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  s.shareForumTags.mockResolvedValue(null);
});

describe('HubForumDiscordService.bind — per-guild serializer (W1)', () => {
  it('a second shared bind waits for the first, then joins its ONE forum', async () => {
    const store = fakeStore();
    const { gw, created, gateway } = fakeGateway(store);
    const svc = makeService(gateway);

    const first = svc.bind(actor, 101, SHARED);
    const second = svc.bind(actor, 102, SHARED);
    await settle();
    // Hub 102 is queued behind hub 101's Discord create — it never looked.
    expect(gw.createForum).toHaveBeenCalledTimes(1);
    expect(gw.listForums).toHaveBeenCalledTimes(1);

    created.resolve(forumInfo('chan-1'));
    await Promise.all([first, second]);
    expect(gw.createForum).toHaveBeenCalledTimes(1);
    expect(store.forums.map((f) => f.channelId)).toEqual(['chan-1']);
    expect(store.binds.map((b) => [b.guildId, b.forumId])).toEqual([
      [101, 1],
      [102, 1],
    ]);
  });
});

describe('ROK-2432 AC6 — a second hub in the same Discord server stays queued', () => {
  it('reports queued with no step until the lock frees, then completes', async () => {
    const store = fakeStore();
    const { created, gateway } = fakeGateway(store);
    const svc = makeService(gateway);
    const steps: string[] = [];
    const runner: BindRunner = {
      precheck: (guildId, body) => svc.precheck(guildId, body),
      bindPrepared: (a, guildId, prepared, onStep) =>
        svc.bindPrepared(a, guildId, prepared, (step) => {
          steps.push(step);
          onStep?.(step);
        }),
    };
    const jobs = new HubForumDiscordBindJobs(runner);

    const first = svc.bind(actor, 101, SHARED); // holds the 'g1' lock
    await settle();
    await jobs.start(actor, 102, SHARED);
    await settle();
    expect(steps).toEqual([]);
    expect(jobs.get(102)).toMatchObject({ state: 'running', step: 'queued' });

    created.resolve(forumInfo('chan-1'));
    await first;
    await jobs.settled(102);
    expect(steps[0]).toBe('forum');
    expect(jobs.get(102)).toMatchObject({ state: 'done', step: null });
    expect(store.binds.map((b) => b.guildId)).toEqual([101, 102]);
  });
});

describe('HubForumDiscordService.unbind — delete under the bind lock (M1)', () => {
  it('a bind joining the managed forum mid-unbind keeps it alive', async () => {
    const store = fakeStore();
    const { gw, created, gateway } = fakeGateway(store);
    const svc = makeService(gateway);
    const madeFirst = svc.bind(actor, 101, SHARED);
    created.resolve(forumInfo('chan-1'));
    await madeFirst;
    const held = deferred<ForumInfo>();
    gw.fetchForum.mockImplementationOnce(() => held.promise);

    const join = svc.bind(actor, 102, SHARED);
    await settle(); // hub 102 picked chan-1 and waits on Discord
    const leave = svc.unbind(101, true);
    await settle();
    expect(gw.deleteForum).not.toHaveBeenCalled();

    held.resolve(forumInfo('chan-1'));
    await Promise.all([join, leave]);
    expect(gw.deleteForum).not.toHaveBeenCalled();
    expect(store.binds.map((b) => b.guildId)).toEqual([102]);
  });

  it('still deletes a managed forum nobody binds any more', async () => {
    const store = fakeStore();
    const { gw, created, gateway } = fakeGateway(store);
    const svc = makeService(gateway);
    const bound = svc.bind(actor, 101, SHARED);
    created.resolve(forumInfo('chan-1'));
    await bound;
    await svc.unbind(101, true);
    expect(gw.deleteForum).toHaveBeenCalledWith('chan-1');
    expect(q.deleteForumRow).toHaveBeenCalledWith(db, 1);
  });
});

describe('ROK-2296 unbind — the last hub out frees the bot webhooks', () => {
  async function boundTo(hubs: number[]) {
    const store = fakeStore();
    const { gw, created, gateway } = fakeGateway(store);
    const svc = makeService(gateway);
    const binds = hubs.map((h) => svc.bind(actor, h, SHARED));
    created.resolve(forumInfo('chan-1'));
    await Promise.all(binds);
    return { gw, svc };
  }

  it('deletes them when the last binding leaves without deleteForum', async () => {
    const { gw, svc } = await boundTo([101]);
    await svc.unbind(101, false);
    expect(gw.deleteOwnWebhooks).toHaveBeenCalledWith('chan-1');
    expect(gw.deleteForum).not.toHaveBeenCalled();
    expect(q.deleteForumRow).not.toHaveBeenCalled();
  });

  it('keeps them while another hub still binds the forum', async () => {
    const { gw, svc } = await boundTo([101, 102]);
    await svc.unbind(101, true);
    expect(gw.deleteOwnWebhooks).not.toHaveBeenCalled();
    expect(gw.deleteForum).not.toHaveBeenCalled();
  });

  it('leaves it to deleteForum when the bot-made forum itself goes', async () => {
    const { gw, svc } = await boundTo([101]);
    await svc.unbind(101, true);
    expect(gw.deleteForum).toHaveBeenCalledWith('chan-1');
    expect(gw.deleteOwnWebhooks).not.toHaveBeenCalled();
  });
});

describe('ROK-2337 bind — a webhook timeout discards a forum this bind made', () => {
  const OWN = { ack: true, mode: 'create', target: 'own', name: 'Raiders' };
  const OLD = '123456789012345678';
  const EXISTING = { ack: true, mode: 'existing', channelId: OLD };

  function timedOut() {
    const store = fakeStore();
    const t = fakeGateway(store);
    t.gw.ensureWebhook.mockRejectedValue(new WebhookCreateTimeoutError());
    q.deleteForumRow.mockResolvedValue();
    return { store, ...t, svc: makeService(t.gateway) };
  }

  it('create mode: deletes the new channel and its row, then 503s', async () => {
    const { store, gw, created, svc } = timedOut();
    created.resolve(forumInfo('chan-new', 'raiders'));
    await expect(svc.bind(actor, 101, OWN)).rejects.toMatchObject({
      status: 503,
    });
    expect(gw.discardCreatedForum).toHaveBeenCalledTimes(1);
    expect(gw.discardCreatedForum).toHaveBeenCalledWith('chan-new');
    expect(q.deleteForumRow).toHaveBeenCalledWith(db, 1);
    expect(store.binds).toEqual([]);
  });

  it('create mode: keeps the row when Discord refuses the channel delete (ROK-2454)', async () => {
    const { gw, created, svc } = timedOut();
    gw.discardCreatedForum.mockResolvedValueOnce(false);
    created.resolve(forumInfo('chan-new', 'raiders'));
    await expect(svc.bind(actor, 101, OWN)).rejects.toMatchObject({
      status: 503,
    });
    expect(gw.discardCreatedForum).toHaveBeenCalledWith('chan-new');
    expect(q.deleteForumRow).not.toHaveBeenCalled();
  });

  it('existing channel: 503s and never deletes the channel', async () => {
    const { gw, svc } = timedOut();
    await expect(svc.bind(actor, 101, EXISTING)).rejects.toMatchObject({
      status: 503,
    });
    expect(gw.discardCreatedForum).not.toHaveBeenCalled();
    expect(q.deleteForumRow).not.toHaveBeenCalled();
  });

  it('still 503s when dropping the forum row fails', async () => {
    const { gw, created, svc } = timedOut();
    q.deleteForumRow.mockRejectedValue(new Error('db down'));
    created.resolve(forumInfo('chan-new', 'raiders'));
    await expect(svc.bind(actor, 101, OWN)).rejects.toMatchObject({
      status: 503,
    });
    expect(gw.discardCreatedForum).toHaveBeenCalledWith('chan-new');
  });

  it('create mode success: binds and deletes nothing', async () => {
    const store = fakeStore();
    const { gw, created, gateway } = fakeGateway(store);
    created.resolve(forumInfo('chan-new', 'raiders'));
    await makeService(gateway).bind(actor, 101, OWN);
    expect(gw.discardCreatedForum).not.toHaveBeenCalled();
    expect(q.deleteForumRow).not.toHaveBeenCalled();
    expect(store.binds.map((b) => b.guildId)).toEqual([101]);
  });
});

describe("ROK-2434 bind — closes the hub's planning posts, then kicks the sweep", () => {
  const OWN = { ack: true, mode: 'create', target: 'own', name: 'Raiders' };

  it('runs the hook after the binding insert and the kick after the bind', async () => {
    const store = fakeStore();
    const { created, gateway } = fakeGateway(store);
    created.resolve(forumInfo('chan-new', 'raiders'));
    const hook = fakeBindClose();
    await makeService(gateway, hook).bind(actor, 101, OWN);
    expect(hook.closeAfterBind).toHaveBeenCalledWith(101);
    expect(hook.kickSweep).toHaveBeenCalledTimes(1);
    const insertAt = q.insertBinding.mock.invocationCallOrder[0] ?? Infinity;
    const hookAt = hook.closeAfterBind.mock.invocationCallOrder[0] ?? -1;
    const kickAt = hook.kickSweep.mock.invocationCallOrder[0] ?? -1;
    expect(insertAt).toBeLessThan(hookAt);
    expect(hookAt).toBeLessThan(kickAt);
  });

  it('a bind that fails before the insert neither closes nor kicks', async () => {
    const store = fakeStore();
    const t = fakeGateway(store);
    t.gw.ensureWebhook.mockRejectedValue(new WebhookCreateTimeoutError());
    q.deleteForumRow.mockResolvedValue();
    t.created.resolve(forumInfo('chan-new', 'raiders'));
    const hook = fakeBindClose();
    await expect(
      makeService(t.gateway, hook).bind(actor, 101, OWN),
    ).rejects.toMatchObject({ status: 503 });
    expect(hook.closeAfterBind).not.toHaveBeenCalled();
    expect(hook.kickSweep).not.toHaveBeenCalled();
  });
});
