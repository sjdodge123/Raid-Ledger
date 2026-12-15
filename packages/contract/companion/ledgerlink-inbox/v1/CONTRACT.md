# LedgerLink inbox v1 (`ledgerlink-inbox`)

**Owner: Raid Ledger.** Zod source of truth:
`packages/contract/src/companion-ledgerlink-inbox.schema.ts` (the file renderer is
`companion-ledgerlink-inbox-lua.ts`). `schema.json` is generated from it. If this
prose and the Zod source ever disagree, the Zod source wins and the prose is the
bug. Story: ROK-2460 (S3 of ROK-2457).

## Purpose

A hub editor can change a guild's message of the day (MOTD) on Raid Ledger. Only
a character in the game can set it in WoW. This contract carries the wanted MOTD
from Raid Ledger to the LedgerLink addon, so the addon can tell the guild leader
that the hub holds a newer MOTD than the game shows.

It is the one server to Companion **data** contract. Every other Companion
contract is pushed by the Companion to Raid Ledger.

## Direction

1. Raid Ledger answers the Companion's HTTP request (section "HTTP").
2. The Companion validates the answer, re-serialises only the pinned fields and
   writes them into `Inbox.lua` in each WoW flavor folder that has LedgerLink
   installed (section "File").
3. LedgerLink reads the file at UI load (section "Matching guidance").

Raid Ledger lists a guild only while the game is behind the hub: once a
LedgerLink report carries the hub text, the entry disappears and the Companion
writes the empty inbox.

## Shape (`$defs/inbox`, `$defs/inbox-entry`)

The HTTP body and the JSON inside the file are the same shape. Every object is
strict: an unknown key rejects the whole inbox.

| Field | Type | Rule |
|---|---|---|
| `inboxVersion` | literal `1` | |
| `guilds` | array of entries | 0 to 20 (`LEDGERLINK_INBOX_MAX_GUILDS`), sorted by `hubGuildId` ascending, no duplicate `hubGuildId` |

Each entry, in this key order:

| Field | Type | Rule |
|---|---|---|
| `hubGuildId` | integer > 0 | the hub guild id; for diagnostics only |
| `region` | `us`, `kr`, `eu`, `tw` or `cn` | same names as LedgerLink `Identity.REGIONS`; a closed enum |
| `guildName` | string, 1 to 64 | the in-game guild name; one line (see Text rules) |
| `guildNameKey` | string, 1 to 64 | the lower-cased in-game name, the identity key; one line (see Text rules) |
| `realm` | string, 1 to 64, or `null` | `null` for realm-less (Forever) guilds, meaning "do not compare realm"; one line (see Text rules) |
| `motd` | string, 1 to 255 UTF-16 code units | no C0/C1 control character or DEL, except `\n` and `\r` (the hub MOTD rule); no lone surrogate |
| `motdSha256` | 64 lower-case hex | SHA-256 of `motd` encoded as UTF-8; must match `motd` |
| `hubUpdatedAt` | ISO-8601 UTC, millisecond precision | when the hub MOTD last changed, for example `2026-12-01T18:30:00.000Z` |

Text rules:

- `guildName`, `guildNameKey` and `realm` hold no control character at all:
  nothing from U+0000 to U+001F (so no tab, `\n` or `\r`) and nothing from
  U+007F to U+009F. A guild or realm name is one line.
- `motd` follows the hub MOTD rule: the same characters are refused, except
  `\n` and `\r`.
- No string field (`guildName`, `guildNameKey`, `realm`, `motd`) holds a lone
  UTF-16 surrogate (a high surrogate U+D800 to U+DBFF not followed by a low one,
  or a low surrogate U+DC00 to U+DFFF not preceded by a high one). The
  Companion's JSON parser refuses them. A proper surrogate pair (an emoji, for
  example) is fine.
- Lengths count UTF-16 code units, as JavaScript `length` does.

`motdSha256` lets the addon remember "already announced this text" without
storing the text. The package exports `ledgerlinkInboxSha256Hex(text)`, a
synchronous SHA-256 that runs in Node and in the browser.

There is no timestamp at the top level, so identical answers render identical
bytes and the Companion writes only on a real change.

## HTTP

`GET /companion/v1/ledgerlink-inbox` with `Authorization: Bearer rlcd_...` (the
device token from [`device-link/v1/`](../../device-link/v1/CONTRACT.md)).

| Status | Body | Companion action |
|---|---|---|
| 200 | `$defs/inbox`, parsed through `LedgerlinkInboxSchema` before it is sent | write the file if the bytes changed |
| 401 | `{ "code": "unauthorized" }` from the device guard | write the empty inbox |
| 429 | throttled (global throttler or the guard's failed-auth budget) | keep the last file, retry later |

No other status is part of the contract. The Companion treats a 404 (an older
server) as the empty answer, and any 5xx or network error as transient (keep the
last file). The response carries `Cache-Control: no-store`. When the WoW plugin
is inactive the server answers 200 with the empty inbox.

The Companion ignores unknown keys in the body and re-serialises only the pinned
fields, so a future additive server field cannot reach the addon folder until
the Companion pins it. It never writes server bytes through.

## File (data, never code)

The Companion writes `<flavor>/Interface/AddOns/LedgerLink/Inbox.lua`
(`LEDGERLINK_INBOX_FILE`) atomically (temp file plus rename) as exactly one line:

```
RaidLedgerInbox = [=[<JSON>]=]
```

followed by one `\n`, where:

- `RaidLedgerInbox` is `LEDGERLINK_INBOX_GLOBAL`.
- `<JSON>` is the inbox serialised compactly (no spaces), keys in the order of
  the tables above.
- The long-bracket level n (the number of `=`) is the smallest integer of at
  least 1 such that the JSON does not contain `]`, then n `=`, then `]`. Level 0
  is never used. `ledgerlinkInboxBracketLevel(text)` computes it and
  `renderLedgerlinkInboxLua(inbox)` produces the whole file.
- JSON escaping is standard: `"` and `\` and every control character are
  escaped, so a newline in `motd` is the two characters backslash and `n`. The
  line never holds a raw newline inside a string, and the JSON never starts with
  a newline, so Lua's skip-first-newline rule cannot eat a byte.
- The file is at most `LEDGERLINK_INBOX_FILE_MAX_BYTES` (65536) bytes. The
  contract spec renders 20 worst-case entries and proves they fit.

The empty inbox, written whenever nothing is wanted, is exactly:

```
RaidLedgerInbox = [=[{"inboxVersion":1,"guilds":[]}]=]
```

LedgerLink ships `Inbox.lua` as a stub with comments only, so `RaidLedgerInbox`
is `nil` until the Companion writes it. A reader treats `nil`, a non-string, an
unparsable string and `guilds = []` all as "nothing wanted".

The file is data, never code: a reader takes `_G.RaidLedgerInbox` as a string
and decodes it with a JSON reader inside `pcall`, the same way LedgerLink reads
`DevQueue.lua`. It never runs the string as Lua.

The Companion writes the same inbox into every flavor folder whose
`Interface/AddOns/LedgerLink` folder exists, and skips a flavor without
LedgerLink. Writing while WoW runs is allowed; the client reads the file only at
UI load.

## Matching guidance (for LedgerLink)

An entry should apply to the logged-in character when all of these hold:

- `region` equals `Identity.RegionName()`;
- `guildNameKey` equals the lower-cased guild name from `GetGuildInfo("player")`;
- when `realm` is not `null`, `realm` equals `GetRealmName()`.

Lua's `string.lower` folds only ASCII. For a non-ASCII guild name the addon may
compare `guildName` with a Unicode-aware fold instead; both fields are sent for
that reason. An entry carries no game id, so two hubs with the same region and
name in different WoW games would both match.

## Change rules

The rules in the folder [README](../../README.md) apply. In short: a new
optional field the Companion can ignore is additive and stays `v1`; anything
else, including a new `region` value (a server to Companion enum), is breaking
and gets a new `v2/` folder. Every change adds a `CHANGELOG.md` entry.

## Fixtures

All names are invented (README rule 4).

- `fixtures/*.json`: valid inboxes. `empty`, `one-guild`, `realmed-guild`
  (a non-null realm), `tricky-text` (a `motd` holding `]]`, `]=]`, `]==]`, a
  double quote, a backslash and a newline, so its file needs level 3) and
  `max-guilds` (20 sorted entries).
- `fixtures/inbox-lua/<case>.lua`: the exact `Inbox.lua` bytes for each valid
  fixture. The Companion must produce these bytes exactly.
- `fixtures/invalid/*.json` with `EXPECTED.json`: each case mapped to the Zod
  issue `{ path, code }` it must raise.

Guard: `packages/contract/src/__tests__/companion-ledgerlink-inbox-contract.spec.ts`,
plus the `schema.json` drift guard in `api/src/companion/companion-contract.spec.ts`.
