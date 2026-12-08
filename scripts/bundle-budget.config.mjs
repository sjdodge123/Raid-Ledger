/**
 * bundle-budget.config.mjs — ROK-1154 web bundle-size budgets, read by
 * `scripts/check-bundle-size.mjs`.
 *
 * Operator ruling 2026-09-27: each budget is TODAY's measured gzip size +15%
 * (HEADROOM), per class. A budget is a ratchet against regressions, not a
 * target: the story's absolute limits (entry 250 KB, vendor 200 KB, route
 * 100 KB) sat so far above the real sizes that moving recharts into the entry
 * would still have passed.
 *
 * Units: KB = 1024 bytes of `zlib.gzipSync(file, { level: 9 })` output.
 * Per-chunk budgets cover `.js` chunks under `web/dist/assets` only; the
 * stylesheets index.html links count toward `totalInitial` alone. `.map`
 * files never count.
 *
 * Baseline measured 2026-09-26 from `npm run build -w web` on origin/main
 * 542b542a2 (Vite 8 / rolldown, 175 JS chunks, 1041 KB gz in total).
 *
 * Recapture (only on a PR that intentionally grows the bundle): rebuild, run
 * `node scripts/check-bundle-size.mjs --all`, copy the new "gzip KB" values
 * into BASELINE_KB below, re-date this comment and justify it in the PR body.
 * This file lives under `scripts/**` so editing it trips the CI `code` filter.
 *
 * Raising one chunk's budget (operator ruling 2026-10-23): set its baseline to
 * the chunk's NEW measured gzip KB so the budget lands at measured +15%. Never
 * nudge the baseline to the smallest value that passes: a budget with 0%
 * headroom fails the next story's gate for 0.1 KB (hub-page did this on most
 * hub stories in October). Justify the new baseline in the PR body.
 */

/** Growth allowed over the measured baseline before the check fails. */
export const HEADROOM = 1.15;

/** Baseline KB × HEADROOM, rounded UP to 0.1 KB. */
export const withHeadroom = (kb) => Math.ceil(kb * HEADROOM * 10) / 10;

/** Measured 2026-09-26 (gzip -9 KB). Budgets below are derived from these. */
export const BASELINE_KB = {
  // The `<script type="module">` chunk index.html loads (index-*.js).
  // ROK-2327 recapture 2026-12-03: 143.67 -> 9.0 KB measured. The old figure
  // predates ROK-1779 (app-entry became a dynamic import), so the ratchet
  // caught nothing; the entry chunk carries no contract code.
  entry: 9.0,
  // Entry + every chunk index.html loads eagerly (the entry script plus every
  // `<link rel="modulepreload">`), plus the stylesheets it links — they load
  // and block render on every page. Catches growth that is spread across many
  // small eager chunks, or moved from a vendor chunk into another eager chunk,
  // which no per-chunk budget would notice.
  // ROK-2384 recapture 2026-11-28: 129.1 -> 119.1 KB measured (4 JS: index,
  // rolldown-runtime, calendar-vendor, sentry + 1 CSS: calendar-vendor-*.css).
  // date-fns left calendar-vendor (62.6 -> 52.5 KB). calendar-vendor is still
  // eager because rolldown places react/index.js + react-dom/index.js in it and
  // the eager sentry chunk imports React from there (fixed by ROK-2388, below).
  // The old 530.29 baseline
  // predates ROK-1779 (app-entry became a dynamic import of main.tsx).
  // ROK-2388 recapture 2026-11-30: 119.1 -> 129.99 KB measured (4 JS: index,
  // rolldown-runtime, react-vendor, sentry + 0 CSS). React now lives in
  // react-vendor (prioritised chunk groups), so index.html preloads
  // react-vendor (65.75) instead of calendar-vendor (52.3 + 2.3 KB CSS).
  // react-dom's client was already fetched right after by app-entry, so the
  // real signed-out first load (eager + app-entry's static closure) fell
  // 548.4 -> 496.4 KB gz: the calendar chunk and its CSS no longer load.
  totalInitial: 129.99,
  // Keys are the output chunk names from VENDOR_CHUNKS in web/vite.manual-chunks.ts.
  // Rolldown emits @sentry/react as TWO `sentry-*` chunks; every chunk
  // sharing a vendor name is summed into one group. Recaptured 2026-10-14 for
  // Sentry 11: Session Replay moved to its own lazy `sentry-replay` chunk
  // (below), so the eager group fell 88.27 -> 55.49 KB (54.24 + 1.25).
  vendor: {
    // ROK-2388: react/index.js + react/jsx-runtime moved in from
    // calendar-vendor and query-vendor (62.54 baseline -> 65.75 KB measured
    // 2026-11-30).
    'react-vendor': 65.75,
    'query-vendor': 10.02,
    // ROK-2384: date-fns left this group (62.49 -> 52.52 KB measured 2026-11-28).
    // ROK-2388: React left it too (52.52 -> 48.82 KB measured 2026-11-30); it
    // is no longer eager, only the calendar and recharts chunks import it.
    'calendar-vendor': 48.82,
    sentry: 55.49,
    socket: 12.38,
  },
  // Largest lazy chunk WITHOUT a named entry below (game-detail-page when
  // measured; it has its own entry since ROK-1797). Its
  // +15% is the default cap for every other lazy/shared chunk, including new
  // ones — a new chunk bigger than this needs its own named entry.
  lazyDefault: 9.76,
};

/**
 * Named lazy/shared chunks: every non-vendor chunk ≥ 10 KB gz today. Rolldown
 * names a chunk `<name>-<8-char hash>.js`; the checker strips the hash, so
 * `name` is the stable part and survives every rebuild. It changes only when
 * the source module is renamed — the chunk then falls to the default cap and
 * the check says so, which is the moment to rename the entry here.
 * `pattern` covers dependency-owned names that change on a version bump.
 */
const LAZY_NAMED = [
  { name: 'CategoricalChart', kb: 75.37, why: 'recharts core, shared by every chart' },
  { name: 'SocialGraphCanvas', kb: 56.55, why: 'react-force-graph-2d (insights)' },
  { name: 'use-auth', kb: 4.95, why: 'api client + auth hooks; +0.4 KB ROK-1811 viewer-private cache drop on identity change. ROK-1803 re-measured 3.7 -> 3.9 KB: with the contract package `sideEffects: false` the contract schemas the auth hooks use now ship with them instead of in the old shared `dist` chunk. ROK-2370 re-measured 3.9 -> 4.95 KB: sign-in and sign-out forget a pending Discord-app sign-in code (leaf signin-code-storage module) and a magic-link sign-in records the Last used marker (last-signin)' },
  { name: 'schemas', kb: 25.11, why: "zod v4 runtime only (zod/v4/core + classic + the en locale; 0 contract modules per the .js.map sources) — rolldown names it after zod's schemas module. ROK-1803: `packages/contract/package.json` `sideEffects: false` lets rolldown tree-shake the @raid-ledger/contract barrel per importer, so each schema now ships with the chunks that use it. Before: one shared `dist` chunk (zod + every contract schema) 48.8 KB gz; after: this zod-only chunk 25.1 KB gz, sum of all JS 1171.6 -> 1165.7 KB gz. A schema used only by a lazy route no longer reaches this chunk (measured: +0.95 KB on lfg-group-page, 0 here). zod's own size moves it, contract schemas never should" },
  { name: 'lineup-detail-page', kb: 27.51, why: 'route' },
  { name: 'chart-chrome', kb: 26.64, why: 'recharts (bar/line/radar) — ROK-1937: the shared token tooltip/axis module web/src/components/ui/chart-chrome.ts now sits in this shared chunk, so rolldown names it after that module (was `BarChart`); same chunk, +0.26 KB gz measured, baseline unchanged' },
  { name: 'games-page', kb: 19.7, why: 'route' },
  { name: 'scheduling-poll-page', kb: 18.8, why: 'route; ROK-2020 baseline reset to the measured 18.8 KB gz (was 16.29, cap 18.73) per the 2026-10-23 raise rule: the Manage-menu Remove participant row + its confirm dialog live only on this page' },
  { name: 'SchedulingWireframesPage', kb: 16.18, why: 'DEMO_MODE dev route' },
  { name: 'DesignSystemPage', kb: 32.0, why: 'DEMO_MODE dev route; ROK-2430 baseline reset to the measured 32.0 KB gz (was 27.8, cap 32.0, 0.0 KB left) per the 2026-10-23 raise rule: the inline Unlink action demo the design-system rule requires in the same PR (dev route, never shipped to members); ROK-2263 baseline reset to the measured 27.8 KB gz (was 24.0, cap 27.6) per the 2026-10-23 raise rule: the ShowOnceSecretDialog demo the design-system rule requires in the same PR (dev route, never shipped to members); DEMO_MODE dev route; ROK-2136 baseline reset to the measured 24.0 KB gz (was 20.8, cap 23.9) per the 2026-10-23 raise rule: the labelled CopyButton demo + shared DialogBanner the design-system rule requires in the same PR pushed the chunk past the cap (dev route, never shipped to members); ROK-1942 baseline reset to the measured 20.8 KB gz (was 17.9, cap 20.6) per the 2026-10-23 raise rule: the hub Gallery widget + dialog demo (DEMO_MODE-only, dev route never shipped to members) grew the chunk 0.2 KB past the cap; +0.7 KB ROK-1837 §4.25 map viewport demo (FogCanvas, PinLayer, MapControls + demo data have no other eager importer, so they land in this chunk; a lazy split measured +0.3 KB, not less — same as the ROK-1595 band); measured 20.1 KB gz vs the 19.5 cap, operator-approved 2026-10-19; +0.26 KB ROK-1595 busy band, radio cards, away rows (their components are already shared chunks, so a lazy split measured +0.2 KB, not less); +0.3 KB ROK-1774 §4.22 server-schedule layer frame; +0.9 KB ROK-1785 TabRow demo (TabRow + useHashTab have no other importer yet, so they land in this chunk until the guild page ships); +0.3 KB ROK-1876 TabRow More-menu demo + 320px row (a lazy split measured 21.6 KB, worse), cap 20.6 KB operator-approved 2026-10-22' },
  { name: 'SimplifyWireframesPage', kb: 14.61, why: 'DEMO_MODE dev route' },
  {
    pattern: /^chunk-[A-Z0-9]{8}$/,
    label: 'chunk-* (react-router)',
    kb: 13.65,
    why: "react-router's own dist chunk name (chunk-BV7QT456 today); it changes on a react-router bump",
  },
  { name: 'markdown-editor', kb: 138.9, why: 'ROK-1868 TipTap 3.31.4 + ProseMirror + @tiptap/markdown (marked); lazy, loaded only when an editor opens the hub post composer/editor (or /dev/design-system); never modulepreloaded. The only path in is the dynamic import in `ui/markdown/lazy-markdown-editor.tsx` (guarded by lazy-markdown-editor.guard.test.ts); measured 138.9 KB gz 2026-10-20' },
  { name: 'sentry-replay', kb: 38.8, why: 'Sentry 11 Session Replay, dynamically imported after Sentry.init (src/lib/sentry-replay.ts); split out of the eager sentry vendor group' },
  { name: 'app-entry', kb: 152.9, why: "ROK-2384 (2026-11-28): this PR adds +3.4 KB here (157.8 -> 161.2 KB measured; 21 date-fns modules moved in from calendar-vendor, net -6.6 KB per page); the rest of the gap over the 152.9 baseline is main's growth since 2026-11-10. Baseline unchanged (cap 175.9 KB). Operator ruling 2026-11-10 (baseline recapture): 132.9 -> 152.9 KB measured on main 98b384e51 (budget 175.9 KB, measured +15%). The old 152.9 KB budget had 0.0 KB left on main, so PR #2071 (ROK-2153 S3, 153.0 KB) and ROK-2172 (153.2 KB) failed on feature code that is eager by design (hub claim prompt registry, WoW role-filter pills); an entry-chunk diet is logged in TECH-DEBT-BACKLOG.md. Earlier history: ROK-1901 review fixes (2026-10-27): baseline 132.7 -> 132.9 KB measured (budget 152.9 KB, measured +15%): the idle prefetch moved out of app-entry.tsx into `idle-prefetch.ts` (fired by an effect inside the route Suspense, once the first route commits; also warms the More drawer chunks, skipped under Data Saver) and the drawer lazies gained the stale-chunk reload (`reloadOnChunkError` in lib/chunk-error.ts). ROK-1901 lane A (2026-10-27): baseline cut 190.0 -> 132.7 KB measured (budget 152.7 KB, measured +15%): `/events` + `/events/:id` moved into lazy-routes.ts (own chunks `events-page` 8.1 KB + `event-detail-page` 31.2 KB, idle-prefetched from app-entry.tsx, never modulepreloaded) and the More drawer's submenus + game-time editor into `more-drawer-lazy.tsx` (494 -> 346 modules; guarded by app-entry-lazy-boundaries.guard.test.ts). Before: 190.7 KB on main 36fea9f87. Operator ruling 2026-10-25: baseline recaptured to the measured 190.0 KB (main dc378ca86: 194,552 B gz, 8 B under the old 190 KB cap; per-build chunk-hash noise of ~±15 B failed PR #1796 at random, its app-entry byte-identical to main's minus hashes), so the budget is 218.5 KB, measured +15%; ROK-1901 (app-entry diet) still owed. Operator ruling 2026-10-22: raised 187.7 → 190 KB to unblock UI branches while ROK-1901 (app-entry diet) brings it back down. ROK-1779: the former entry body (App, router, query client, shared core). main.tsx now imports it dynamically, after the telemetry decision and Sentry.init, so Sentry's fetch/XHR wrappers exist before native-fetch.ts captures them; measured 2026-10-15, and the index-* entry fell to 5.4 KB by the same move" },
  { name: 'event-detail-page', kb: 35.9, why: "ROK-2272 S9 (2026-11-21): baseline 31.2 -> 35.9 KB measured on the S9 branch (budget 41.3 KB, measured +15%); the 31.2 KB budget (35.9 KB cap) had 0.0 KB left once the Discussion card parts moved to components/discussion and gained the poll/lineup subject plumbing the event card now shares. Earlier: route; ROK-1901 lazied it out of app-entry (it was eager in app-routes.tsx). Roster builder, assignment popup, banner, ActivityTimeline, GameTimeWidget; measured 31.2 KB gz 2026-10-27 vs the 11.3 default cap" },
  { name: 'calendar-page', kb: 20.91, why: 'route; ROK-2384 baseline reset to the measured 20.91 KB gz (was 15.6, cap 18.0) per the 2026-10-23 raise rule: date-fns left the eager calendar-vendor chunk, so the 60 date-fns modules the calendar uses now ship in this lazy route chunk (-10.1 KB on the initial load; +3.4 KB of them moved into app-entry, see its entry). Earlier: baseline recaptured 13.4 -> 15.6 KB measured (15.56 KB gz, budget = measured +15%): +0.2 KB live URL-sync hook — calendar view no longer bounces to Month (overnight td3), plus page-side adoption of ?view= on Back/Forward/links. Earlier: +0.7 KB ROK-1893 P4 hub chip + hub filter on the calendar (operator ruling 2026-10-22: raise to 15.5 KB limit; lazy-splitting the filter grew the chunk), +0.13 KB ROK-1775 server-schedule layer in Month (date-header glyph) and Schedule (muted rows), +0.1 KB Schedule lists server-only days with a muted header (Lead ruling) — the layer pieces share the calendar chunk with CalendarView, their only importer' },
  { name: 'lfg-group-page', kb: 11.81, why: 'route' },
  { name: 'valheim-planner-hub-tab', kb: 14.3, why: 'route; ROK-1948 Planner spoiler gating (11.84 KB, operator-approved 2026-10-24) + ROK-1860 source picker (Modal/BottomSheet picker, source chooser, stored picks): measured 14.3 KB gz; overnight APPLY 2026-10-28, veto on the PR (alt: lazy-load the picker)' },
  { name: 'game-detail-page', kb: 11.9, why: 'Operator ruling 2026-11-10 (baseline recapture): 10.4 -> 11.9 KB measured on main 98b384e51 (budget 13.7 KB, measured +15%). The old 12.0 KB budget had 0.1 KB left and the ROK-2153 S5 branch measured 12.0 KB against it. Earlier history: route; was on lazyDefault (9.76). +0.3 KB ROK-1797 per-game notification bell: trigger, anchored popover / BottomSheet panel, deep-link hook; measured 11.6 KB gz vs the 11.3 default cap (fleet build 0.3 KB over). +0.2 KB ROK-1905 Forever hub widgets: five eager WoW plugin registrations (titles, descriptions, useVisible probes + roster-insights hook) ride along wherever the plugin registry loads; measured 11.8 KB gz vs the 11.73 cap (fleet build 0.0 KB over)' },
  { name: 'hub-page', kb: 17.4, why: 'route; ROK-2263 baseline reset to the measured 17.4 KB gz (was 15.0, cap 17.3) per the 2026-10-23 raise rule: the Valheim link-token dialog this page reaches now renders through the shared ShowOnceSecretDialog (Modal/BottomSheet switch), +0.1 KB; route; was on lazyDefault (9.76). Operator ruling 2026-11-04: baseline recaptured to the measured 15.0 KB gz (main b03d6cb03 CI check: 15.0 vs the 15.0 cap, 0% headroom after the ROK-2075 Gallery zoom and the October hub stories), so the budget is 17.3 KB, measured +15%. Operator ruling 2026-10-23: baseline recaptured to 13.0 KB (ROK-1918 arrange mode measured 12.9 KB gz + ROK-1893 P3 hub polls), so the budget is 15.0 KB, measured +15%, like every other chunk; earlier raises had nudged the baseline only far enough to pass, leaving 0% headroom and a failed gate on nearly every hub story. +0.3 KB ROK-1891 (operator ruling 2026-10-23): per-kind hub copy + the /hubs path helpers; measured 12.7 KB gz vs the 12.6 cap, cap now 12.9. +0.24 KB ROK-1787 guild S3: Raids tab, schedule, attendance leaderboard, role composition, hero Next-raid chip; measured 11.57 KB gz vs the 11.57 default cap (fleet build 0.0 KB over). +0.9 KB ROK-1788 guild S4: lazy mirror/picker loader glue — the `__vite__mapDeps` preload list for the mirror chunk (1.16 KB gz, ~60 asset paths, since the chunk reaches app-entry); module set otherwise identical to main. Mirror 3.61 KB + picker 1.73 KB split out; measured 12.52 KB gz (main 11.29), cap 12.6. ROK-1830 S5: the route chunk is named `hub-page` since the guild page became the game-agnostic hub (`guild-page.tsx` -> `components/hub/hub-page.tsx`) — same route, renamed entry, baseline deliberately unchanged so the cap stays 12.6. The S5 onboarding checklist first measured 13.0-13.2 KB gz; it is now lazy and editor-only (`hub-overview.tsx`), which brought the chunk to 11.6 KB gz, 1.0 KB under the cap' },
  { name: 'bg3-upload-save-sheet', kb: 11.31, why: 'lazy; was on lazyDefault (9.76, cap 11.3). +<0.1 KB add-saves confirm lock (overnight td4): the Add my saves checkboxes lock while the bind runs or the cross-hub Move here confirm is open (bg3-add-saves-sheet.tsx shares this chunk with the upload sheet); measured 11.31 KB gz (11,580 B) vs the 11.3 cap, 9 B over; deduping the confirm check saved 1 B. Baseline = measured, budget 13.1 KB per the 2026-10-23 raise rule' },
];

/**
 * Named `.wasm` assets (gzip -9 KB, hash stripped). Only fetched on demand, so
 * they never count toward `totalInitial`; a `.wasm` with no entry here fails.
 */
const WASM_NAMED = [
  { name: 'rl_collectors_web_bg', kb: 94.6, why: 'ROK-2070 re-vendor: baseline reset to the measured 94.6 KB gz (rl-collectors-web @ rl-companion 4deba4b, 226,841 B raw / 96,873 B gz measured 2026-11-03; the meta.lsf GameID reader + LZ4 frame decoder). Was 87.7 (ROK-1960 @ e767eadf, 212,554 B raw / 89,834 B gz, 2026-10-30). Fetched only when the upload sheet parses a save. Re-vendor with scripts/vendor-bg3-wasm.mjs, then reset this baseline to the new measured size' },
];

const mapValues = (obj, fn) =>
  Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(v)]));

/** Budgets consumed by the checker (KB). */
export default {
  entryKB: withHeadroom(BASELINE_KB.entry),
  totalInitialKB: withHeadroom(BASELINE_KB.totalInitial),
  vendorGroupsKB: mapValues(BASELINE_KB.vendor, withHeadroom),
  lazyDefaultKB: withHeadroom(BASELINE_KB.lazyDefault),
  lazyOverrides: LAZY_NAMED.map(({ kb, ...rest }) => ({
    ...rest,
    baselineKB: kb,
    budgetKB: withHeadroom(kb),
  })),
  wasmAssets: WASM_NAMED.map(({ kb, ...rest }) => ({ ...rest, baselineKB: kb, budgetKB: withHeadroom(kb) })),
  // ROK-2388: chunks (and their CSS) that must never load on every page. The
  // check fails if index.html modulepreloads/links one, or if one is in the
  // static import graph of a chunk index.html loads or of an `eagerRoots`
  // chunk. calendar-vendor turned eager when it claimed React; its size never
  // tripped `totalInitial`, so it is guarded by name.
  neverEager: ['calendar-vendor'],
  // Chunks every page loads although index.html does not preload them:
  // main.tsx imports app-entry dynamically on every page (ROK-1779).
  eagerRoots: ['app-entry'],
};
