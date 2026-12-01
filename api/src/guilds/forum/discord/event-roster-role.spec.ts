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
  resolveEventRole,
  roleMentionAsToken,
  stripEventRole,
  type EventRoleGuild,
  type EventRoleRef,
} from './event-roster-role';
import { EventRosterRoleService } from './event-roster-role.service';

const KEY = SETTING_KEYS.DISCORD_EVENT_ROLE_ID;

interface FakeRole extends EventRoleRef {
  name: string;
}

function fakeGuild(roles: FakeRole[], canManage = true) {
  const create = jest
    .fn()
    .mockResolvedValue({ id: 'new-1', mentionable: true });
  const guild: EventRoleGuild = {
    roleById: (id) => roles.find((r) => r.id === id) ?? null,
    roleByName: (name) => roles.find((r) => r.name === name) ?? null,
    canManageRoles: () => canManage,
    createRole: create,
  };
  return { guild, create };
}

const EVENT_ROLE: FakeRole = { id: 'r-9', name: 'event', mentionable: true };

describe('resolveEventRole (ROK-2393)', () => {
  it('finds the role by the stored id, even when renamed', async () => {
    const renamed = { ...EVENT_ROLE, name: 'roster' };
    const { guild, create } = fakeGuild([renamed]);
    await expect(resolveEventRole(guild, 'r-9')).resolves.toEqual({
      status: 'found',
      id: 'r-9',
      mentionable: true,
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
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('creates the role when missing and the bot has Manage Roles', async () => {
    const { guild, create } = fakeGuild([]);
    await expect(resolveEventRole(guild, null)).resolves.toEqual({
      status: 'created',
      id: 'new-1',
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

/** A discord.js-shaped guild over plain arrays. */
function djsGuild(roles: FakeRole[], canManage: boolean) {
  const create = jest
    .fn()
    .mockResolvedValue({ id: 'new-1', mentionable: true });
  const cache = {
    get: (id: string) => roles.find((r) => r.id === id),
    find: (fn: (r: FakeRole) => boolean) => roles.find(fn),
  };
  const me = { permissions: { has: () => canManage } };
  const guild = { roles: { cache, create }, members: { me } };
  return { guild: guild as unknown as Guild, create };
}

function build(guild: Guild | null): EventRosterRoleService {
  const client = { getGuild: () => guild, getClient: () => null };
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

describe('EventRosterRoleService.keepEmpty (ROK-2393)', () => {
  it('keepEmpty strips the role from a member who gained it', async () => {
    const { guild } = djsGuild([EVENT_ROLE], true);
    const remove = jest.fn().mockResolvedValue(undefined);
    const m = { id: 'u1', roles: { cache: new Set(['r-9']), remove } };
    await build(guild).keepEmpty(m as unknown as GuildMember);
    expect(remove).toHaveBeenCalledWith('r-9', EVENT_ROLE_REASON);
  });
});
