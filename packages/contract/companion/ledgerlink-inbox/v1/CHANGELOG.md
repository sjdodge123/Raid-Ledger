# LedgerLink inbox: changelog

A new optional field the Companion can ignore stays in `v1/`. Anything else,
including a new `region` value, is breaking and gets a new `vN/` folder (see the
folder [README](../../README.md), rule 3).

## v1 (ROK-2460)

Initial version, additive (a new contract folder; nothing existing changes).

- `GET /companion/v1/ledgerlink-inbox` returns `$defs/inbox`: the guilds whose
  hub MOTD the game does not show yet, for guilds the device owner can edit.
- The Companion writes the same JSON into
  `<flavor>/Interface/AddOns/LedgerLink/Inbox.lua` as
  `RaidLedgerInbox = [=[<JSON>]=]`, with golden files in `fixtures/inbox-lua/`.
- `guildName`, `guildNameKey` and `realm` refuse every control character
  (U+0000 to U+001F, U+007F to U+009F, `\n` and `\r` included), and every
  string field refuses a lone UTF-16 surrogate. Settled before v1 shipped, so
  still v1.
