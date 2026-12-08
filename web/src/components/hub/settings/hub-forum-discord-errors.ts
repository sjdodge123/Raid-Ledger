/**
 * ROK-2208 — plain-words copy for the bind (PUT) error codes and the bot's
 * permission names. A reserved own-forum name belongs on the name field;
 * every other refusal shows in the form's alert line. ROK-2432: a failed bind
 * job's `error` ({ code, message, missing }) reads through the same copy.
 */
import {
    HUB_FORUM_DISCORD_DEFAULT_CHANNEL_NAME,
    HUB_FORUM_DISCORD_LEGACY_CHANNEL_NAMES,
    HUB_FORUM_DISCORD_TAG_LIMIT,
} from '@raid-ledger/contract';
import { errorBodyOf } from '../../../lib/api/api-error';
import type { HubForumDiscordBindError } from './hub-forum-discord-api';

/** A refused POST (an `Error` with its body) or a failed job's `error`. */
export type BindFailure = Error | HubForumDiscordBindError;

/** "ManageWebhooks" → "Manage Webhooks"; already-spaced labels pass through. */
export function permissionLabel(permission: string): string {
    return permission.replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** "Manage Webhooks, Manage Threads". */
export function permissionList(permissions: readonly string[]): string {
    return permissions.map(permissionLabel).join(', ');
}

function errorCode(error: unknown): string | undefined {
    const code = errorBodyOf(error)?.code;
    return typeof code === 'string' ? code : undefined;
}

const LEGACY_NAMES: readonly string[] = HUB_FORUM_DISCORD_LEGACY_CHANNEL_NAMES;

/** The reserved name the admin typed ("Hub Forums" → "hub-forums"), or the default. */
function reservedNameTyped(typed: string): string {
    const slug = typed
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_-]+/gu, '-')
        .replace(/^-+|-+$/g, '');
    return LEGACY_NAMES.includes(slug) ? slug : HUB_FORUM_DISCORD_DEFAULT_CHANNEL_NAME;
}

/** The inline name-field error, or undefined when the error is not a reserved name. */
export function nameFieldError(error: unknown, typed = ''): string | undefined {
    if (errorCode(error) !== 'FORUM_DISCORD_NAME_RESERVED') return undefined;
    const name = reservedNameTyped(typed);
    const owner = name === HUB_FORUM_DISCORD_DEFAULT_CHANNEL_NAME ? 'is the shared forum' : `is reserved for the shared forum (#${HUB_FORUM_DISCORD_DEFAULT_CHANNEL_NAME})`;
    return `#${name} ${owner}. Pick another name for this hub’s own forum.`;
}

/** The body fields the copy reads, wherever the failure came from. */
function failureFields(failure: BindFailure): { code: string | undefined; missing: unknown; message: string } {
    if (!(failure instanceof Error)) return { code: failure.code, missing: failure.missing, message: failure.message };
    const body = errorBodyOf(failure);
    return { code: typeof body?.code === 'string' ? body.code : undefined, missing: body?.missing, message: failure.message };
}

function missingList(missing: unknown): string {
    return Array.isArray(missing) ? permissionList(missing.filter((m): m is string => typeof m === 'string')) : '';
}

/** The form's alert line for a refused bind or a failed bind job; null when the name field shows it. */
export function bindErrorMessage(failure: BindFailure): string | null {
    const { code, missing, message } = failureFields(failure);
    switch (code) {
        case 'FORUM_DISCORD_NAME_RESERVED': return null;
        case 'FORUM_DISCORD_CHANNEL_PRIVATE':
            return 'This forum is private in Discord. Raid Ledger only syncs forums everyone in the server can see.';
        case 'FORUM_DISCORD_TAG_LIMIT':
            return `That Discord forum already carries the maximum of ${String(HUB_FORUM_DISCORD_TAG_LIMIT)} tags. Pick this hub’s own channel instead.`;
        case 'FORUM_DISCORD_MISSING_PERMS': {
            const list = missingList(missing);
            return `The bot is missing ${list || 'a permission'} on Discord. Give it ${list ? 'those permissions' : 'the permission'}, then try again.`;
        }
        case 'DISCORD_BOT_OFFLINE': return 'The Discord bot is offline. Try again once it’s back.';
        case 'FORUM_DISCORD_WEBHOOK_TIMEOUT': return 'Discord is slow to create the forum webhook right now. Try again in a minute.';
        case 'FORUM_DISCORD_BIND_RUNNING': return 'Sync is already being turned on for this hub.';
        default: return message || 'Couldn’t turn on sync. Try again.';
    }
}
