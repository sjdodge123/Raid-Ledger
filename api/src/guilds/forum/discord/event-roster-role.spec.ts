/**
 * ROK-2393 — provisioning of the empty, mentionable `event` role: found by
 * the stored id, found by name, created, or missing Manage Roles (one
 * warning, no crash); the role mention → `@event` rewrite; keeping it empty.
 */
import { Logger } from '@nestjs/common';
import type { Guild, GuildMember } from 'discord.js';
import type { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import { SETTING_KEYS } from '../../../drizzle/schema/app-settings';
import type { SettingsService } from '../../../settings/settings.service';
import { hasEventPing } from '../roster-ping/roster-ping.detect';
import {
  EVENT_ROLE_NAME,
  EVENT_ROLE_REASON,
  oldestRoleNamed,
  resolveEventRole,
  roleMentionAsToken,
  stripEventRole,
  type EventRoleGuild,
  type EventRoleHolder,
  type EventRoleRef,
} from './event-roster-role';
import { EventRosterRoleService } from './event-roster-role.service';
import { fetchGuildMembers } from '../../../discord-bot/game-roles/game-role-discord.helpers';

jest.mock('../../../discord-bot/game-roles/game-role-discord.helpers', () => ({
  fetchGuildMembers: jest.fn(),
}));
const fetchMembers = jest.mocked(fetchGuildMembers);

const KEY = SETTING_KEYS.DISCORD_EVENT_ROLE_ID;

interface FakeRole extends EventRoleRef {
  name: string;
  /** Members holding it in the FULL member list (not the cache). */
  memberCount: number;
}

const NEW_ROLE: EventRoleRef = {
  id: 'new-1',
  mentionable: true,
  editable: true,
};

/** `n` members holding `roleId`, each with a spy on `roles.remove`. */
function holders(roleId: string, n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `${roleId}-holder-${i}`,
    roles: {
      cache: new Set([roleId]),
      remove: jest.fn().mockResolvedValue(undefined),
    },
  }));
}

function fakeGuild(roles: FakeRole[], canManage = true) {
  const create = jest.fn().mockResolvedValue(NEW_ROLE);
  const guild: EventRoleGuild = {
    roleById: (id) => roles.find((r) => r.id === id) ?? null,
    roleByName: (name) => roles.find((r) => r.name === name) ?? null,
    holdersOf: (id) => {
      const r = roles.find((x) => x.id === id);
      const list = r ? holders(r.id, r.memberCount) : [];
      return Promise.resolve(list as unknown as EventRoleHolder[]);
    },
    canManageRoles: () => canManage,
    createRole: create,
  };
  return { guild, create };
}

const EVENT_ROLE: FakeRole = {
  id: 'r-9',
  name: 'event',
  mentionable: true,
  memberCount: 0,
  editable: true,
};

describe('resolveEventRole (ROK-2393)', () => {
  it('finds the role by the stored id, even when renamed', async () => {
    const renamed = { ...EVENT_ROLE, name: 'roster' };
    const { guild, create } = fakeGuild([renamed]);
    await expect(resolveEventRole(guild, 'r-9')).resolves.toEqual({
      status: 'found',
      id: 'r-9',
      mentionable: true,
      editable: true,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('falls back to the exact name when the stored id is gone or unset', async () => {
    const { guild } = fakeGuild([{ ...EVENT_ROLE, id: 'r-2' }]);
    await expect(resolveEventRole(guild, 'deleted')).resolves.toMatchObject({
      status: 'found',
      id: 'r-2',
    });
    await expect(resolveEventRole(guild, null)).resolves.toMatchObject({
      id: 'r-2',
    });
  });

  it('does not take a role whose name only differs in case', async () => {
    const { guild, create } = fakeGuild([{ ...EVENT_ROLE, name: 'Event' }]);
    await expect(resolveEventRole(guild, null)).resolves.toEqual({
      status: 'created',
      id: 'new-1',
      editable: true,
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('creates the role when missing and the bot has Manage Roles', async () => {
    const { guild, create } = fakeGuild([]);
    await expect(resolveEventRole(guild, null)).resolves.toEqual({
      status: 'created',
      id: 'new-1',
      editable: true,
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('reports no_permission without Manage Roles and creates nothing', async () => {
    const { guild, create } = fakeGuild([], false);
    await expect(resolveEventRole(guild, null)).resolves.toEqual({
      status: 'no_permission',
    });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('resolveEventRole: a role that already has members (ROK-2393)', () => {
  it('never adopts a role found by name that already has members', async () => {
    const { guild, create } = fakeGuild([{ ...EVENT_ROLE, memberCount: 3 }]);
    await expect(resolveEventRole(guild, null)).resolves.toEqual({
      status: 'occupied',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps the role it stored itself even when someone holds it', async () => {
    const { guild } = fakeGuild([{ ...EVENT_ROLE, memberCount: 1 }]);
    await expect(resolveEventRole(guild, 'r-9')).resolves.toMatchObject({
      status: 'found',
      id: 'r-9',
    });
  });
});

describe('oldestRoleNamed (ROK-2393)', () => {
  it('picks the lowest snowflake among same-named roles, by number', () => {
    const roles = [
      { id: '1000', name: 'event' },
      { id: '200', name: 'event' },
      { id: '100', name: 'Event' },
      { id: '300', name: 'event' },
    ];
    expect(oldestRoleNamed(roles, 'event')?.id).toBe('200');
    expect(oldestRoleNamed(roles, 'missing')).toBeUndefined();
  });
});

describe('roleMentionAsToken (ROK-2393)', () => {
  it('turns the role mention into a token the text detector accepts', () => {
    const out = roleMentionAsToken('start moved,<@&9>!', '9');
    expect(out).toBe('start moved, @event !');
    expect(hasEventPing(out)).toBe(true);
  });

  it('leaves other roles alone', () => {
    expect(hasEventPing(roleMentionAsToken('<@&8> hi', '9'))).toBe(false);
  });
});

describe('stripEventRole (ROK-2393)', () => {
  function member(roleIds: string[]) {
    const remove = jest.fn().mockResolvedValue(undefined);
    const roles = { cache: new Set(roleIds), remove };
    return { member: { roles } as unknown as GuildMember, remove };
  }

  it('removes the role from a member who holds it', async () => {
    const { member: m, remove } = member(['r-9', 'r-1']);
    await expect(stripEventRole(m, 'r-9')).resolves.toBe(true);
    expect(remove).toHaveBeenCalledWith('r-9', EVENT_ROLE_REASON);
  });

  it('leaves everyone else untouched', async () => {
    const { member: m, remove } = member(['r-1']);
    await expect(stripEventRole(m, 'r-9')).resolves.toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });
});

const settings = { get: jest.fn(), set: jest.fn() };

/**
 * A discord.js role over a `FakeRole`. `Role#members` is the member CACHE,
 * kept empty here: holders exist only in the fetched member list.
 */
function djsRole(r: EventRoleRef & { name: string }) {
  return { ...r, members: { size: 0 } };
}

/** A discord.js-shaped guild over plain arrays. */
function djsGuild(roles: FakeRole[], canManage: boolean) {
  const create = jest
    .fn()
    .mockResolvedValue(djsRole({ ...NEW_ROLE, name: 'event' }));
  const all = roles.map(djsRole);
  const members = roles.flatMap((r) => holders(r.id, r.memberCount));
  fetchMembers.mockResolvedValue(
    new Map(members.map((m) => [m.id, m])) as unknown as Awaited<
      ReturnType<typeof fetchGuildMembers>
    >,
  );
  const cache = {
    get: (id: string) => all.find((r) => r.id === id),
    values: () => all.values(),
  };
  const me = { permissions: { has: () => canManage } };
  const guild = { roles: { cache, create }, members: { me } };
  return { guild: guild as unknown as Guild, create, members };
}

function build(guild: Guild | null): EventRosterRoleService {
  const client = { getGuild: () => guild, getClient: () => null };
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  return new EventRosterRoleService(
    client as unknown as DiscordBotClientService,
    settings as unknown as SettingsService,
  );
}

describe('EventRosterRoleService (ROK-2393)', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    jest.resetAllMocks();
    settings.get.mockResolvedValue(null);
    settings.set.mockResolvedValue(undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  it('creates the role mentionable, unhoisted, without permissions, and stores its id', async () => {
    const { guild, create } = djsGuild([], true);
    await expect(build(guild).roleId()).resolves.toBe('new-1');
    expect(create).toHaveBeenCalledWith({
      name: EVENT_ROLE_NAME,
      mentionable: true,
      hoist: false,
      permissions: [],
      reason: EVENT_ROLE_REASON,
    });
    expect(settings.set).toHaveBeenCalledWith(KEY, 'new-1');
  });

  it('stores the id of a role found by name; skips the write when already stored', async () => {
    const { guild } = djsGuild([EVENT_ROLE], true);
    await expect(build(guild).roleId()).resolves.toBe('r-9');
    expect(settings.set).toHaveBeenCalledWith(KEY, 'r-9');
    settings.set.mockClear();
    settings.get.mockResolvedValue('r-9');
    await expect(build(guild).roleId()).resolves.toBe('r-9');
    expect(settings.set).not.toHaveBeenCalled();
  });

  it('without Manage Roles: null, one warning, one resolution (no retry storm)', async () => {
    const { guild, create } = djsGuild([], false);
    const svc = build(guild);
    await expect(svc.roleId()).resolves.toBeNull();
    await expect(svc.roleId()).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(settings.get).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/Manage Roles/);
  });

  it('a failing create resolves to null with a warning, never throws', async () => {
    const { guild, create } = djsGuild([], true);
    create.mockRejectedValue(new Error('Missing Permissions'));
    await expect(build(guild).roleId()).resolves.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('no guild yet → null without touching settings', async () => {
    await expect(build(null).roleId()).resolves.toBeNull();
    expect(settings.get).not.toHaveBeenCalled();
  });
});

describe('EventRosterRoleService: members, duplicates, reconnects (ROK-2393)', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    jest.resetAllMocks();
    settings.get.mockResolvedValue(null);
    settings.set.mockResolvedValue(undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  it('a role named "event" with members: null, one warning, never stored', async () => {
    const { guild, create } = djsGuild(
      [{ ...EVENT_ROLE, memberCount: 2 }],
      true,
    );
    await expect(build(guild).roleId()).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(settings.set).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/already has members/);
  });

  it('adopts the OLDEST role when several are named "event"', async () => {
    const newer = { ...EVENT_ROLE, id: '900000000000000002' };
    const older = { ...EVENT_ROLE, id: '900000000000000001' };
    const { guild } = djsGuild([newer, older], true);
    await expect(build(guild).roleId()).resolves.toBe(older.id);
  });

  it('a reconnect while the first resolve is still creating does not create twice', async () => {
    const { guild, create } = djsGuild([], true);
    let finish: (r: unknown) => void = () => {};
    create.mockImplementation(() => new Promise((res) => (finish = res)));
    const svc = build(guild);
    const first = svc.roleId();
    svc.handleBotConnected();
    await new Promise((r) => setImmediate(r));
    finish(djsRole({ ...NEW_ROLE, name: 'event' }));
    await expect(first).resolves.toBe('new-1');
    await expect(svc.roleId()).resolves.toBe('new-1');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('a reconnect after a settled resolve resolves again', async () => {
    const { guild } = djsGuild([], false);
    const svc = build(guild);
    await svc.roleId();
    svc.handleBotConnected();
    await svc.roleId();
    expect(settings.get).toHaveBeenCalledTimes(2);
  });
});

describe('EventRosterRoleService: authoritative holders (ROK-2393)', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    jest.resetAllMocks();
    settings.get.mockResolvedValue(null);
    settings.set.mockResolvedValue(undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  it('a holder missing from the member cache is still seen: refused, one fetch', async () => {
    const { guild, create } = djsGuild(
      [{ ...EVENT_ROLE, memberCount: 1 }],
      true,
    );
    await expect(build(guild).roleId()).resolves.toBeNull();
    expect(fetchMembers).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    expect(settings.set).not.toHaveBeenCalled();
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/already has members/);
  });

  it('a stored role with holders: kept, and stripped from every holder', async () => {
    settings.get.mockResolvedValue('r-9');
    const { guild, members } = djsGuild(
      [{ ...EVENT_ROLE, memberCount: 2 }],
      true,
    );
    await expect(build(guild).roleId()).resolves.toBe('r-9');
    expect(members).toHaveLength(2);
    for (const m of members) {
      expect(m.roles.remove).toHaveBeenCalledWith('r-9', EVENT_ROLE_REASON);
    }
  });

  it('a stored role above the bot: no strip attempt, one warning', async () => {
    settings.get.mockResolvedValue('r-9');
    const { guild, members } = djsGuild(
      [{ ...EVENT_ROLE, memberCount: 1, editable: false }],
      true,
    );
    await expect(build(guild).roleId()).resolves.toBe('r-9');
    expect(members[0]?.roles.remove).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/cannot keep it empty/);
  });

  it('a failed member list on the stored path warns and keeps the role', async () => {
    settings.get.mockResolvedValue('r-9');
    const { guild } = djsGuild([EVENT_ROLE], true);
    fetchMembers.mockRejectedValue(new Error('rate limited'));
    await expect(build(guild).roleId()).resolves.toBe('r-9');
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/Could not empty/);
  });
});

describe('EventRosterRoleService.keepEmpty (ROK-2393)', () => {
  function holder() {
    const remove = jest.fn().mockResolvedValue(undefined);
    const m = { id: 'u1', roles: { cache: new Set(['r-9']), remove } };
    return { m: m as unknown as GuildMember, remove };
  }

  beforeEach(() => {
    jest.resetAllMocks();
    settings.get.mockResolvedValue(null);
    settings.set.mockResolvedValue(undefined);
  });

  it('keepEmpty strips the role from a member who gained it', async () => {
    const { guild } = djsGuild([EVENT_ROLE], true);
    const { m, remove } = holder();
    await build(guild).keepEmpty(m);
    expect(remove).toHaveBeenCalledWith('r-9', EVENT_ROLE_REASON);
  });

  it('a role above the bot: one warning, no strip attempts on any update', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { guild } = djsGuild([{ ...EVENT_ROLE, editable: false }], true);
    const svc = build(guild);
    const { m, remove } = holder();
    await svc.keepEmpty(m);
    await svc.keepEmpty(m);
    expect(remove).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/cannot keep it empty/);
    await expect(svc.roleId()).resolves.toBe('r-9');
  });
});
