import { z } from 'zod';
import { hasIngameControlChars, WOW_GUILD_MOTD_MAX } from './guild-ingame-text.schema.js';
import { ledgerlinkInboxSha256Hex } from './companion-ledgerlink-inbox-sha256.js';

// ============================================================
// ROK-2460 — the LedgerLink inbox (S3 of ROK-2457). The one server to
// Companion data contract: Raid Ledger answers
// `GET /companion/v1/ledgerlink-inbox` with `LedgerlinkInboxSchema`, and the
// Companion writes the same JSON into
// `<flavor>/Interface/AddOns/LedgerLink/Inbox.lua` as
// `RaidLedgerInbox = [=[<JSON>]=]` (see companion-ledgerlink-inbox-lua.ts).
// Normative prose: packages/contract/companion/ledgerlink-inbox/v1/CONTRACT.md.
// ============================================================

/** Contract folder id (not a registry entry, like device-link and dev-bridge). */
export const LEDGERLINK_INBOX_CONTRACT_ID = 'ledgerlink-inbox';

/** Contract version; also the folder `v1/`. */
export const LEDGERLINK_INBOX_CONTRACT_VERSION = 1;

/** The single global `Inbox.lua` assigns (a long-bracket JSON string). */
export const LEDGERLINK_INBOX_GLOBAL = 'RaidLedgerInbox';

/** File name inside `<flavor>/Interface/AddOns/LedgerLink/`. */
export const LEDGERLINK_INBOX_FILE = 'Inbox.lua';

/** Most guild entries one inbox carries. */
export const LEDGERLINK_INBOX_MAX_GUILDS = 20;

/** Largest `Inbox.lua` in bytes (UTF-8); the worst-case inbox fits under it. */
export const LEDGERLINK_INBOX_FILE_MAX_BYTES = 65536;

/** WoW regions, the same names as LedgerLink `Identity.REGIONS`. Closed enum. */
export const LEDGERLINK_INBOX_REGIONS = ['us', 'kr', 'eu', 'tw', 'cn'] as const;

/** Longest guild name, name key and realm. */
export const LEDGERLINK_INBOX_NAME_MAX = 64;

// eslint-disable-next-line no-control-regex
const NAME_CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** True when `text` holds a C0/C1 control character or DEL, `\n` and `\r` included (a name is one line). */
export function hasLedgerlinkInboxNameControlChars(text: string): boolean {
    return NAME_CONTROL_RE.test(text);
}

/** True when `text` holds a UTF-16 surrogate without its pair (the Companion's JSON parser refuses it). */
export function hasLoneSurrogate(text: string): boolean {
    return LONE_SURROGATE_RE.test(text);
}

const noLoneSurrogate = { message: 'holds a lone UTF-16 surrogate' } as const;

const name = z
    .string()
    .min(1)
    .max(LEDGERLINK_INBOX_NAME_MAX)
    .refine((text) => !hasLedgerlinkInboxNameControlChars(text), { message: 'holds a control character' })
    .refine((text) => !hasLoneSurrogate(text), noLoneSurrogate);

/** One guild whose hub MOTD the game does not show yet. */
export const LedgerlinkInboxEntrySchema = z
    .object({
        hubGuildId: z.number().int().positive(),
        region: z.enum(LEDGERLINK_INBOX_REGIONS),
        guildName: name,
        guildNameKey: name,
        realm: name.nullable(),
        motd: z
            .string()
            .min(1)
            .max(WOW_GUILD_MOTD_MAX)
            .refine((text) => !hasIngameControlChars(text), { message: 'motd holds a control character' })
            .refine((text) => !hasLoneSurrogate(text), noLoneSurrogate),
        motdSha256: z.string().regex(/^[0-9a-f]{64}$/, 'motdSha256 must be 64 lower-case hex characters'),
        hubUpdatedAt: z.iso.datetime({ precision: 3 }),
    })
    .strict()
    .superRefine((entry, ctx) => {
        if (entry.motdSha256 !== ledgerlinkInboxSha256Hex(entry.motd)) {
            ctx.addIssue({ code: 'custom', path: ['motdSha256'], message: 'motdSha256 is not the SHA-256 of motd' });
        }
    });

/** Issue for every entry whose `hubGuildId` is not above the previous one (sorted ascending, unique). */
function checkSortedUnique(guilds: readonly { hubGuildId: number }[], ctx: z.RefinementCtx): void {
    let previous = 0;
    guilds.forEach((guild, index) => {
        if (guild.hubGuildId <= previous) {
            ctx.addIssue({
                code: 'custom',
                path: ['guilds', index, 'hubGuildId'],
                message: 'guilds must be sorted by hubGuildId ascending with no duplicate',
            });
        }
        previous = guild.hubGuildId;
    });
}

/** The HTTP 200 body and the JSON inside `Inbox.lua` (one shape, D2). */
export const LedgerlinkInboxSchema = z
    .object({
        inboxVersion: z.literal(LEDGERLINK_INBOX_CONTRACT_VERSION),
        guilds: z.array(LedgerlinkInboxEntrySchema).max(LEDGERLINK_INBOX_MAX_GUILDS),
    })
    .strict()
    .superRefine((inbox, ctx) => checkSortedUnique(inbox.guilds, ctx));

export type LedgerlinkInboxRegion = (typeof LEDGERLINK_INBOX_REGIONS)[number];
export type LedgerlinkInboxEntry = z.output<typeof LedgerlinkInboxEntrySchema>;
export type LedgerlinkInbox = z.output<typeof LedgerlinkInboxSchema>;

/** The answer that means "nothing wanted". */
export const LEDGERLINK_INBOX_EMPTY: LedgerlinkInbox = { inboxVersion: LEDGERLINK_INBOX_CONTRACT_VERSION, guilds: [] };
