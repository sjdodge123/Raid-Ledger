/**
 * ROK-2393 — the empty, mentionable `event` role that makes `@event`
 * autocomplete in Discord. Discord lets no bot add entries to the
 * @-mention picker; a role named `event` with no members shows up there and
 * its mention pings nobody. The bot treats `<@&roleId>` in an event post
 * exactly like the plain-text `@event` of ROK-2390.
 *
 * This file is the pure edge: how the role is found or created, and how a
 * role mention becomes the `@event` token the core service already detects.
 */
import {
  PermissionFlagsBits,
  type Guild,
  type GuildMember,
  type Role,
} from 'discord.js';

/** The role's exact name — what members type after `@`. */
export const EVENT_ROLE_NAME = 'event';

/** Audit-log reason for every change the bot makes to the role. */
export const EVENT_ROLE_REASON =
  'Raid Ledger: the empty @event role pings the signed-up roster (ROK-2393)';

/** The parts of a role the provisioning reads. */
export interface EventRoleRef {
  id: string;
  mentionable: boolean;
}

/** The guild operations the provisioning needs (adapter for tests). */
export interface EventRoleGuild {
  roleById(id: string): EventRoleRef | null;
  roleByName(name: string): EventRoleRef | null;
  canManageRoles(): boolean;
  createRole(): Promise<EventRoleRef>;
}

export type EventRoleResolution =
  | { status: 'found'; id: string; mentionable: boolean }
  | { status: 'created'; id: string }
  | { status: 'no_permission' };

/**
 * Stored id → exact name `event` → create it (mentionable, not hoisted, no
 * permissions) when the bot has Manage Roles; otherwise `no_permission`.
 */
export async function resolveEventRole(
  guild: EventRoleGuild,
  storedId: string | null,
): Promise<EventRoleResolution> {
  const stored = storedId === null ? null : guild.roleById(storedId);
  const existing = stored ?? guild.roleByName(EVENT_ROLE_NAME);
  if (existing !== null) {
    return {
      status: 'found',
      id: existing.id,
      mentionable: existing.mentionable,
    };
  }
  if (!guild.canManageRoles()) return { status: 'no_permission' };
  const created = await guild.createRole();
  return { status: 'created', id: created.id };
}

function roleRef(role: Role | undefined): EventRoleRef | null {
  return role ? { id: role.id, mentionable: role.mentionable } : null;
}

/** The discord.js guild behind `EventRoleGuild`. */
export function eventRoleGuild(guild: Guild): EventRoleGuild {
  return {
    roleById: (id) => roleRef(guild.roles.cache.get(id)),
    roleByName: (name) =>
      roleRef(guild.roles.cache.find((r) => r.name === name)),
    canManageRoles: () =>
      guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles) ??
      false,
    createRole: async () => {
      const role = await guild.roles.create({
        name: EVENT_ROLE_NAME,
        mentionable: true,
        hoist: false,
        permissions: [],
        reason: EVENT_ROLE_REASON,
      });
      return { id: role.id, mentionable: role.mentionable };
    },
  };
}

/**
 * The message text with every `<@&roleId>` turned into a bare `@event`
 * token (spaced, so the token boundaries always hold).
 */
export function roleMentionAsToken(content: string, roleId: string): string {
  return content.split(`<@&${roleId}>`).join(' @event ');
}

/** The role must stay empty: strip it from a member who gained it. */
export async function stripEventRole(
  member: Pick<GuildMember, 'roles'>,
  roleId: string,
): Promise<boolean> {
  if (!member.roles.cache.has(roleId)) return false;
  await member.roles.remove(roleId, EVENT_ROLE_REASON);
  return true;
}
