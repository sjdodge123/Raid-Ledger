> **Date:** 2026-12-05
> **Linear:** ROK-2410, ROK-2411, ROK-2412 (outlines in §7)
> **Status:** feasibility spike, read-only. Five product rulings recorded in §2 (operator, 2026-12-05).

# Twitch stream support — feasibility spike

**Ask:** start small with live icons on the website and streaming-site links on players' profiles; add a Twitch integration for further automation; then a live-stream channel, so any player who opts in is announced by Raid Ledger and the Discord bot in a Raid Ledger managed Discord channel when they go live.

**Verdict: feasible in three standard stories.** The Twitch app credentials, token minting, Redis caching, the player embed, a live badge and a text-channel announce pattern already exist. What is missing is everything per-player.

> **Method note.** Repo claims carry a `file:line` checked on `af9beacee`. Twitch claims were read from `dev.twitch.tv/docs` on 2026-12-05 through a fetch lane and are quoted; re-check them when the spec is written. Anything marked **Proposal** is a design suggestion, not something that exists.

---

## 1. What exists today

| Piece | Where | Notes |
|---|---|---|
| Per-game live streams route | `api/src/igdb/igdb-pricing.controller.ts:79` (`GET /games/:id/streams`) | Top 10 streams of the game's Twitch category. Signed-in only since ROK-2398 (#2453). |
| Helix call + retry | `api/src/igdb/igdb-streams.helpers.ts:55` | `helix/streams?game_id=…&first=10`, 8 s timeout, 3 attempts. |
| Cache | `api/src/igdb/igdb.constants.ts:103` | Redis SWR, 300 s. |
| Twitch app token | `api/src/igdb/igdb-api.helpers.ts:32` (`fetchTwitchToken`) | Client-credentials token from the IGDB client ID and secret. Those credentials are a Twitch app. |
| Credentials storage | `api/src/settings/settings.service.ts:230` (`getIgdbConfig`) | Admin-entered, optional per instance. |
| Twitch category per game | `api/src/drizzle/schema/games.ts:51` (`twitchGameId`) | |
| Player embed | `web/src/components/games/TwitchStreamEmbed.tsx:56` | Passes `parent=<hostname>`; game detail page only. |
| CSP | `nginx/snippets/security-headers.conf` | `frame-src` already lists `https://player.twitch.tv`. |
| Live badge | `web/src/components/events/LiveBadge.tsx` | Fuchsia pill with a ping dot, used for live events. |
| Presence intent + listener | `api/src/discord-bot/discord-bot-client.helpers.ts:139`, `api/src/discord-bot/listeners/activity.listener.ts:15` | `GuildPresences` is on. The listener handles `Playing` only and ignores `Streaming`. |
| Text-channel announce precedent | `packages/contract/src/channel-bindings.schema.ts:3` (`quick-play-announcements`), `api/src/discord-bot/services/quick-play-announce.helpers.ts:35` | A bound text channel that receives bot posts. |
| Account-link flow | `api/src/auth/link-start.controller.ts:51`, `:68` | Nonce + browser-bound cookie (ROK-1630), for Discord and Steam only. |

**Not present:** a Twitch ID or any social link on `users` (`api/src/drizzle/schema/users.ts`), a per-player live status, a stream-announcement binding purpose, a Twitch account link, any Twitch plugin.

---

## 2. Rulings (operator, 2026-12-05)

| # | Question | Ruling |
|---|---|---|
| 1 | How is "live" detected? | **Twitch polling.** Discord `Streaming` presence is not used. |
| 2 | Whose streams may the bot announce? | **Verified Twitch link only.** A typed profile link gets the live icon but is never announced. |
| 3 | Which streams of an opted-in player are announced? | **Every stream**, with the game shown. |
| 4 | Which platforms get profile links? | **Twitch, YouTube and Kick links.** Live icons and announcements are Twitch-only for now. |
| 5 | Which plugin owns it? | **A new built-in `twitch` plugin** that can be deactivated. |

Ruling 2 makes the announcement story depend on the account-link story.

---

## 3. Twitch platform constraints

- **Get Streams** accepts an app token and up to 100 `user_id` or `user_login` values per request: *"You may specify a maximum of 100 IDs"*. Repeat the parameter per value; a comma-separated list returns 400. One request per 100 channels per poll is far inside the Helix token bucket.
- **EventSub `stream.online` / `stream.offline`** need *"No authorization required"*, but webhooks need *"the HTTPS protocol and port 443, and its host must resolve to a public IPv4 address"*, and the WebSocket transport refuses app tokens. Polling has neither limit, so it works on any self-hosted instance. EventSub is a later optimisation, not a prerequisite.
- **Channel schedule:** creating a segment needs a user token with `channel:manage:schedule`, and *"Only partners and affiliates may add non-recurring broadcasts."* Pushing Raid Ledger events to a Twitch schedule is therefore out for most players.
- **Clips:** `Get Clips` accepts an app token and `broadcaster_id` with a `started_at`/`ended_at` window. Possible later source for hub media; no account link needed.
- **Embeds:** `parent` is required on iframe embeds and *"Embedded video windows must be at least 400x300 pixels."* A live icon links out; it does not embed.
- **Storage terms** (already analysed in `rok-1476-provider-terms-addendum.md` §1): Twitch content may be cached for 24 hours and must not be re-distributed. Live state stays in Redis with a short TTL, is never written to Postgres and never passes through the relay hub. Not legal advice.

---

## 4. Proposed design

Everything in this section is a **Proposal**.

### 4.1 Plugin

A built-in `twitch` plugin: `api/src/plugins/twitch/` and `web/src/plugins/twitch/register.ts`, declared in `HUB_PLUGIN_MANIFESTS` (`packages/contract/src/plugin-hub-manifests.ts`) with its behaviours (the poll job, the announcer) and a `setup` section:

- the Twitch app client ID and secret (the same ones the IGDB panel holds; say where they go, never the value);
- phase 2: the OAuth redirect URI to register on that Twitch app;
- phase 3: a text channel bound with the stream-announcement purpose.

A deactivated plugin runs no poll and posts nothing. Removing a link still cleans up its data.

### 4.2 Data

One table, `user_stream_links`: `user_id`, `platform` (`twitch` | `youtube` | `kick`), `handle`, `twitch_user_id` (null until verified), `verified_at`, `announce_opt_in`. One row per user and platform. Handles are validated per platform and rendered as links built by the server, never as raw user-supplied URLs.

Live state is a Redis entry per live user with a TTL a little longer than the poll interval. Nothing about a stream (title, viewer count, thumbnail) is persisted.

### 4.3 Live detection

A named `@Cron` in the plugin, every one to two minutes:

1. Load Twitch links of active users (skip `deactivated_at`).
2. Call Get Streams in batches of 100 with the existing app token; verified links by `user_id`, typed links by `user_login`.
3. Write the live set to Redis; diff against the previous set to emit `went-live` / `went-offline` events in-process.

No credentials configured means no poll and no icons; the rest of the app is unaffected.

### 4.4 Web

- **Profile edit:** three optional fields (Twitch, YouTube, Kick) and, from phase 2, a "Verify with Twitch" action and the announce opt-in.
- **Profile, Players list, rosters:** platform link icons on the profile; the live badge beside a player who is live, linking to the stream. Signed-in viewers only, matching ROK-2398.
- A read route such as `GET /users/live` returns the current live set so lists make one request.

This adds UI, so it needs an approved reference before coding (`docs/runbooks/reference-designs.md`). Reusing `LiveBadge` on an avatar is likely a `New pattern:` line in the PR.

### 4.5 Twitch account link (phase 2)

Authorization-code flow with **no scopes**, reusing the ROK-1630 nonce and cookie pattern. The callback reads the Twitch user ID and login, stores them with `verified_at`, and **discards the tokens**. Nothing secret is stored, and no refresh job is needed. A Twitch account can be linked to one Raid Ledger user.

### 4.6 Announcements (phase 3)

- A new binding purpose, for example `stream-announcements`: text channel, no game. It needs a branch in the binding invariant (`packages/contract/src/channel-bindings.schema.ts:149`) and in `/bind`.
- On `went-live` for a user with a verified link and `announce_opt_in`, the bot posts one embed (player, title, game, link) in every channel bound with that purpose.
- One post per stream: dedupe on the Helix stream `id`, with a key that expires inside 24 hours. A stream that drops and returns under the same `id` is not re-announced.
- Optional later: edit the post to "ended" on `went-offline`.

---

## 5. Testing

| Change | Tier |
|---|---|
| Poll, diff and dedupe logic | Unit, with Helix mocked. |
| Link CRUD, live route, OAuth callback | Integration (Jest, real DB), Twitch mocked. |
| Profile fields and live badge | Playwright, desktop and mobile, both colour families. |
| Bot announcement | Companion-bot smoke test, driven by a new `/admin/test/*` fixture that injects a `went-live` event. CI has no Twitch keys and nobody can go live on demand. |

---

## 6. Risks

- **Typed links are unverified.** Mitigated by ruling 2: unverified links are never announced. A typed link can still show a live icon for someone else's channel; an admin can remove it.
- **Login renames.** A typed login can go stale; verified links poll by `user_id` and are immune.
- **Optional credentials.** Instances without the Twitch app key get links but no live status. The plugin's install sheet must say so.
- **Terms.** Posting a title and game to Discord is what every go-live bot does, but the 24-hour and no-redistribution rules still mean: Redis only, no relay.
- **Scope creep.** YouTube and Kick live detection, EventSub, clips and schedule sync are all out of these three stories.

---

## 7. Story outlines

1. **ROK-2410 — feat: streaming links on profiles and Twitch live icons.** New `twitch` plugin and manifest; `user_stream_links` migration; additive contract; profile fields for Twitch, YouTube and Kick; poll cron and Redis live set; live route; live badge on profile, Players list and rosters. Needs a design reference. Could split into links (a) and live status (b) if the diff runs large.
2. **ROK-2411 — feat: verify a Twitch channel by signing in with Twitch.** Blocked by ROK-2410. No-scope OAuth link on the ROK-1630 pattern; stores ID and login only; plugin setup gains the redirect URI. Touches `api/src/auth/**`: standard tier, security review.
3. **ROK-2412 — feat: go-live announcements in a bound Discord channel.** New binding purpose; per-player opt-in; announcer with per-stream dedupe; `/admin/test/*` fixture; companion-bot smoke test. Blocked by ROK-2410 and ROK-2411.
