import { z } from 'zod';
import {
    LEDGERLINK_INBOX_CONTRACT_VERSION,
    LEDGERLINK_INBOX_FILE_MAX_BYTES,
    LEDGERLINK_INBOX_GLOBAL,
    LedgerlinkInboxEntrySchema,
    LedgerlinkInboxSchema,
} from './companion-ledgerlink-inbox.schema.js';

// ============================================================
// LedgerLink inbox v1 JSON Schema (ROK-2460).
// `packages/contract/companion/ledgerlink-inbox/v1/schema.json` is GENERATED here:
// run `npm run build -w packages/contract && node packages/contract/scripts/gen-companion-schemas.mjs`.
// `src/__tests__/companion-ledgerlink-inbox-contract.spec.ts` and the api C7
// drift guard fail when the committed file differs.
// ============================================================

/** `$id` of the ledgerlink-inbox JSON Schema. */
export const LEDGERLINK_INBOX_SCHEMA_ID =
    `https://raid.gamernight.net/contracts/companion/ledgerlink-inbox/v${LEDGERLINK_INBOX_CONTRACT_VERSION}/schema.json`;

/** Every body of the contract, keyed by its `$defs` name. The server sends both (output mode). */
export const LEDGERLINK_INBOX_MESSAGES = {
    inbox: LedgerlinkInboxSchema,
    'inbox-entry': LedgerlinkInboxEntrySchema,
} as const satisfies Record<string, z.ZodType>;

function toDef(schema: z.ZodType): Record<string, unknown> {
    const generated: Record<string, unknown> = z.toJSONSchema(schema, {
        target: 'draft-2020-12',
        io: 'output',
        unrepresentable: 'throw',
    });
    const { $schema: _drop, ...def } = generated;
    return def;
}

function buildDefs(): Record<string, Record<string, unknown>> {
    const defs: Record<string, Record<string, unknown>> = {};
    for (const [name, schema] of Object.entries(LEDGERLINK_INBOX_MESSAGES)) defs[name] = toDef(schema);
    return defs;
}

/** The JSON Schema object for `companion/ledgerlink-inbox/v1`; the root accepts none. */
export function buildLedgerlinkInboxJsonSchema(): Record<string, unknown> {
    return {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        $id: LEDGERLINK_INBOX_SCHEMA_ID,
        title: `LedgerLink inbox v${LEDGERLINK_INBOX_CONTRACT_VERSION}`,
        description:
            'GENERATED from packages/contract/src/companion-ledgerlink-inbox.schema.ts. Do not edit by hand. ' +
            '$defs/inbox is the body of GET /companion/v1/ledgerlink-inbox and the JSON inside ' +
            `<flavor>/Interface/AddOns/LedgerLink/Inbox.lua, written as ${LEDGERLINK_INBOX_GLOBAL} = [=[<JSON>]=] ` +
            '(smallest long-bracket level >= 1 the JSON does not close). Refinements enforced by the Zod schema but not ' +
            'expressible here: guilds sorted by hubGuildId ascending with no duplicate; motdSha256 equals the SHA-256 ' +
            'of motd encoded as UTF-8; motd holds no C0/C1 control character or DEL except \\n and \\r; motd length ' +
            `is counted in UTF-16 code units; the rendered Inbox.lua is at most ${LEDGERLINK_INBOX_FILE_MAX_BYTES} bytes. ` +
            'See CONTRACT.md.',
        $defs: buildDefs(),
        not: {},
    };
}

/** Exact file contents of `companion/ledgerlink-inbox/v1/schema.json` (2-space indent, trailing newline). */
export function serializeLedgerlinkInboxJsonSchema(): string {
    return `${JSON.stringify(buildLedgerlinkInboxJsonSchema(), null, 2)}\n`;
}
