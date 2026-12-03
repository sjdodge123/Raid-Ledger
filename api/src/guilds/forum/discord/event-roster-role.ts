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
import { fetchGuildMembers } from '../../../discord-bot/game-roles/game-role-discord.helpers';

/** The role's exact name — what members type after `@`. */
export const EVENT_ROLE_NAME = 'event';

/** Audit-log reason for every change the bot makes to the role. */
export const EVENT_ROLE_REASON =
  'Raid Ledger: the empty @event role pings the signed-up roster (ROK-2393)';

/** The parts of a role the provisioning reads. */
export interface EventRoleRef {
  id: string;
  mentionable: boolean;
  /** False when the role sits above the bot's highest role. */
  editable: boolean;
}

/** A member holding the role: enough to strip it again. */
export type EventRoleHolder = Pick<GuildMember, 'id' | 'roles'>;

/** The guild operations the provisioning needs (adapter for tests). */
export interface EventRoleGuild {
  roleById(id: string): EventRoleRef | null;
  roleByName(name: string): EventRoleRef | null;
  /**
   * Every member holding the role, from a full member list — NOT
   * `Role#members`, which only sees cached members (ROK-2393 Codex P1).
   */
  holdersOf(roleId: string): Promise<EventRoleHolder[]>;
  canManageRoles(): boolean;
  createRole(): Promise<EventRoleRef>;
}

export type EventRoleResolution =
  | { status: 'found'; id: string; mentionable: boolean; editable: boolean }
  | { status: 'created'; id: string; editable: boolean }
  | { status: 'occupied' }
  | { status: 'no_permission' };

function found(role: EventRoleRef): EventRoleResolution {
  const { id, mentionable, editable } = role;
  return { status: 'found', id, mentionable, editable };
}

/**
 * Stored id → exact name `event` → create it (mentionable, not hoisted, no
 * permissions) when the bot has Manage Roles; otherwise `no_permission`.
 * A role found only by name that already has members is never adopted
 * (`occupied`): its mention would ping them, and keeping it empty would
 * strip a role the guild uses for something else.
 */
export async function resolveEventRole(
  guild: EventRoleGuild,
  storedId: string | null,
): Promise<EventRoleResolution> {
  const stored = storedId === null ? null : guild.roleById(storedId);
  if (stored !== null) return found(stored);
  const byName = guild.roleByName(EVENT_ROLE_NAME);
  if (byName !== null) {
    const holders = await guild.holdersOf(byName.id);
    return holders.length > 0 ? { status: 'occupied' } : found(byName);
  }
  if (!guild.canManageRoles()) return { status: 'no_permission' };
  const created = await guild.createRole();
  return { status: 'created', id: created.id, editable: created.editable };
}

/** Snowflake order without BigInt: shorter is older, then lexicographic. */
function olderId(a: string, b: string): boolean {
  return a.length !== b.length ? a.length < b.length : a < b;
}

/** The oldest (lowest-snowflake) role with exactly this name, if any. */
export function oldestRoleNamed<T extends { id: string; name: string }>(
  roles: Iterable<T>,
  name: string,
): T | undefined {
  let oldest: T | undefined;
  for (const r of roles) {
    if (r.name === name && (!oldest || olderId(r.id, oldest.id))) oldest = r;
  }
  return oldest;
}

function refOf(role: Role): EventRoleRef {
  const { id, mentionable, editable } = role;
  return { id, mentionable, editable };
}

function roleRef(role: Role | undefined): EventRoleRef | null {
  return role ? refOf(role) : null;
}

/**
 * The discord.js guild behind `EventRoleGuild`. Build one per resolve: the
 * member list is fetched at most once (REST pages, not the rate-limited
 * gateway op-8) and shared by every `holdersOf` call on this adapter.
 */
export function eventRoleGuild(guild: Guild): EventRoleGuild {
  let members: ReturnType<typeof fetchGuildMembers> | null = null;
  return {
    holdersOf: async (roleId) => {
      members ??= fetchGuildMembers(guild);
      const all = await members;
      return [...all.values()].filter((m) => m.roles.cache.has(roleId));
    },
    roleById: (id) => roleRef(guild.roles.cache.get(id)),
    roleByName: (name) =>
      roleRef(oldestRoleNamed(guild.roles.cache.values(), name)),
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
      return refOf(role);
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
