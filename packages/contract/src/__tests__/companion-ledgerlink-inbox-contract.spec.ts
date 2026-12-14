/// <reference types="node" />
/**
 * ROK-2460 — ledgerlink-inbox v1 conformance + drift guard (spec section 1g).
 * - every golden `fixtures/*.json` parses; every `fixtures/invalid/*.json` is
 *   rejected with the issue path + code in `fixtures/invalid/EXPECTED.json`;
 * - `schema.json` equals a fresh generation;
 * - `renderLedgerlinkInboxLua(fixture)` equals `fixtures/inbox-lua/<case>.lua`
 *   byte for byte, and the long string inside each golden parses back to the fixture;
 * - the worst-case inbox renders under `LEDGERLINK_INBOX_FILE_MAX_BYTES`;
 * - the bracket level is the smallest one the JSON cannot close;
 * - the pure-JS SHA-256 agrees with node:crypto.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { serializeLedgerlinkInboxJsonSchema } from '../companion-ledgerlink-inbox-json-schema.js';
import { ledgerlinkInboxBracketLevel, renderLedgerlinkInboxLua } from '../companion-ledgerlink-inbox-lua.js';
import { ledgerlinkInboxSha256Hex } from '../companion-ledgerlink-inbox-sha256.js';
import {
    LEDGERLINK_INBOX_CONTRACT_ID,
    LEDGERLINK_INBOX_CONTRACT_VERSION,
    LEDGERLINK_INBOX_FILE,
    LEDGERLINK_INBOX_FILE_MAX_BYTES,
    LEDGERLINK_INBOX_GLOBAL,
    LEDGERLINK_INBOX_MAX_GUILDS,
    LEDGERLINK_INBOX_NAME_MAX,
    LEDGERLINK_INBOX_REGIONS,
    type LedgerlinkInbox,
    LedgerlinkInboxSchema,
} from '../companion-ledgerlink-inbox.schema.js';
import { WOW_GUILD_MOTD_MAX } from '../guild-ingame-text.schema.js';

const V1 = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'companion', 'ledgerlink-inbox', 'v1');
const FIX = join(V1, 'fixtures');
const INVALID = join(FIX, 'invalid');
const LUA = join(FIX, 'inbox-lua');

const read = (dir: string, file: string): string => readFileSync(join(dir, file), 'utf8');
const readJson = (dir: string, file: string): unknown => JSON.parse(read(dir, file));
const namesIn = (dir: string, ext = '.json'): string[] =>
    readdirSync(dir)
        .filter((f) => f.endsWith(ext) && f !== 'EXPECTED.json')
        .map((f) => f.slice(0, -ext.length))
        .sort();
const fixture = (name: string): LedgerlinkInbox => LedgerlinkInboxSchema.parse(readJson(FIX, `${name}.json`));

/** The JSON between `[=*[` and `]=*]` of a rendered `Inbox.lua`; throws on any other shape. */
function longString(lua: string): { level: number; json: string } {
    const match = /^RaidLedgerInbox = \[(=+)\[(.*)\]\1\]\n$/s.exec(lua);
    if (match === null) throw new Error(`not an Inbox.lua line: ${lua.slice(0, 60)}`);
    return { level: (match[1] ?? '').length, json: match[2] ?? '' };
}

describe('ledgerlink-inbox v1 constants', () => {
    it('pins the id, version, global, file name and caps', () => {
        expect({
            LEDGERLINK_INBOX_CONTRACT_ID,
            LEDGERLINK_INBOX_CONTRACT_VERSION,
            LEDGERLINK_INBOX_GLOBAL,
            LEDGERLINK_INBOX_FILE,
            LEDGERLINK_INBOX_MAX_GUILDS,
            LEDGERLINK_INBOX_FILE_MAX_BYTES,
            regions: [...LEDGERLINK_INBOX_REGIONS],
        }).toEqual({
            LEDGERLINK_INBOX_CONTRACT_ID: 'ledgerlink-inbox',
            LEDGERLINK_INBOX_CONTRACT_VERSION: 1,
            LEDGERLINK_INBOX_GLOBAL: 'RaidLedgerInbox',
            LEDGERLINK_INBOX_FILE: 'Inbox.lua',
            LEDGERLINK_INBOX_MAX_GUILDS: 20,
            LEDGERLINK_INBOX_FILE_MAX_BYTES: 65536,
            regions: ['us', 'kr', 'eu', 'tw', 'cn'],
        });
    });
});

describe('ledgerlink-inbox v1 fixtures', () => {
    it('ships the five valid cases of spec 1f', () => {
        expect(namesIn(FIX)).toEqual(['empty', 'max-guilds', 'one-guild', 'realmed-guild', 'tricky-text']);
    });

    it.each(namesIn(FIX))('%s parses', (name) => {
        const res = LedgerlinkInboxSchema.safeParse(readJson(FIX, `${name}.json`));
        expect(res.error?.issues ?? []).toEqual([]);
    });

    const expected = new Map(
        Object.entries(
            z.record(z.string(), z.object({ path: z.string(), code: z.string() }).strict()).parse(
                readJson(INVALID, 'EXPECTED.json'),
            ),
        ),
    );

    it('EXPECTED.json lists exactly the invalid fixtures', () => {
        expect([...expected.keys()].sort()).toEqual(namesIn(INVALID));
    });

    it.each(namesIn(INVALID))('%s is rejected at its EXPECTED path + code', (name) => {
        const res = LedgerlinkInboxSchema.safeParse(readJson(INVALID, `${name}.json`));
        const got = (res.error?.issues ?? []).map((i) => ({ path: i.path.join('.'), code: i.code }));
        expect(got).toContainEqual(expected.get(name));
    });

    it('schema.json matches a fresh generation', () => {
        expect(read(V1, 'schema.json')).toBe(serializeLedgerlinkInboxJsonSchema());
    });
});

describe('ledgerlink-inbox v1 Inbox.lua goldens', () => {
    it('ships one golden per valid fixture', () => {
        expect(namesIn(LUA, '.lua')).toEqual(namesIn(FIX));
    });

    it.each(namesIn(FIX))('%s renders byte for byte to its golden', (name) => {
        expect(renderLedgerlinkInboxLua(fixture(name))).toBe(read(LUA, `${name}.lua`));
    });

    it.each(namesIn(FIX))('%s golden long string parses back to the fixture', (name) => {
        const { json } = longString(read(LUA, `${name}.lua`));
        expect(JSON.parse(json)).toEqual(readJson(FIX, `${name}.json`));
    });

    it('the empty inbox is exactly the spec line', () => {
        expect(read(LUA, 'empty.lua')).toBe('RaidLedgerInbox = [=[{"inboxVersion":1,"guilds":[]}]=]\n');
    });

    it('tricky-text needs level 3 or higher, and its golden uses the smallest level', () => {
        const { level, json } = longString(read(LUA, 'tricky-text.lua'));
        expect({ level, smallest: ledgerlinkInboxBracketLevel(json) }).toEqual({ level: 3, smallest: 3 });
    });

    it('keys follow the contract order even when the input object does not', () => {
        const [entry] = fixture('one-guild').guilds;
        if (entry === undefined) throw new Error('one-guild has no entry');
        const shuffled = Object.fromEntries(Object.entries(entry).reverse());
        const inbox = LedgerlinkInboxSchema.parse({ guilds: [shuffled], inboxVersion: 1 });
        expect(renderLedgerlinkInboxLua(inbox)).toBe(read(LUA, 'one-guild.lua'));
    });
});

describe('ledgerlink-inbox v1 bracket level', () => {
    it.each([
        ['', 1],
        [']]', 1],
        [']=]', 2],
        [']=] ]==]', 3],
        [']==]', 1],
        [']=]]==]]===]', 4],
    ])('%j needs level %i', (text, level) => {
        expect(ledgerlinkInboxBracketLevel(text)).toBe(level);
    });
});

describe('ledgerlink-inbox v1 worst-case size', () => {
    /**
     * Every text at its cap, every character at its longest JSON form. Control characters
     * (escaped `\u00XX`) and lone surrogates are rejected, `\n`, `"` and `\` escape to 2 bytes,
     * and a surrogate pair is 4 bytes for 2 code units, so the longest is a BMP character
     * from U+0800 up: 3 UTF-8 bytes per code unit, unescaped.
     */
    function worstCase(): LedgerlinkInbox {
        const name = '\u20ac'.repeat(LEDGERLINK_INBOX_NAME_MAX);
        const motd = '\u20ac'.repeat(WOW_GUILD_MOTD_MAX);
        return LedgerlinkInboxSchema.parse({
            inboxVersion: 1,
            guilds: Array.from({ length: LEDGERLINK_INBOX_MAX_GUILDS }, (_, i) => ({
                hubGuildId: Number.MAX_SAFE_INTEGER - LEDGERLINK_INBOX_MAX_GUILDS + i,
                region: 'us',
                guildName: name,
                guildNameKey: name,
                realm: name,
                motd,
                motdSha256: ledgerlinkInboxSha256Hex(motd),
                hubUpdatedAt: '2026-12-31T23:59:59.999Z',
            })),
        });
    }

    it('20 worst-case entries fit in LEDGERLINK_INBOX_FILE_MAX_BYTES', () => {
        const bytes = Buffer.byteLength(renderLedgerlinkInboxLua(worstCase()), 'utf8');
        expect({ bytes, fits: bytes <= LEDGERLINK_INBOX_FILE_MAX_BYTES }).toEqual({ bytes: 31314, fits: true });
    });
});

describe('ledgerlink-inbox v1 SHA-256', () => {
    it.each(['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'Raid é€😀\n'.repeat(40), '\ud800'])(
        'agrees with node:crypto on %j',
        (text) => {
            expect(ledgerlinkInboxSha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
        },
    );
});

describe('ledgerlink-inbox v1 docs and fixtures', () => {
    it('CONTRACT.md names the file path, the global and the endpoint', () => {
        const doc = read(V1, 'CONTRACT.md');
        expect({
            file: doc.includes(`<flavor>/Interface/AddOns/LedgerLink/${LEDGERLINK_INBOX_FILE}`),
            global: doc.includes(LEDGERLINK_INBOX_GLOBAL),
            route: doc.includes('GET /companion/v1/ledgerlink-inbox'),
        }).toEqual({ file: true, global: true, route: true });
    });

    it('no fixture or doc holds a drive path or a /Users/ path', () => {
        const files = readdirSync(V1, { withFileTypes: true, recursive: true })
            .filter((e) => e.isFile())
            .map((e) => join(e.parentPath, e.name));
        expect(files.length).toBeGreaterThan(20);
        const leaks = files.filter((f) => /[A-Z]:\\|\/Users\//i.test(readFileSync(f, 'utf8')));
        expect(leaks).toEqual([]);
    });
});
