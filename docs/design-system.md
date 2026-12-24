# Raid Ledger — Design System Reference

**Audience: agents about to add or change UI.** Everything below is derived from what ships in `web/src`
today — read the cited files, they are the source of truth and this doc is the index. Nothing here is
aspirational. Per-family shade and per-pattern detail lives in the companion
`docs/design-system-tokens.md`; the rendered version is `/dev/design-system`.

**Why this file exists (operator, 2026-09-13):** "A lot of new features end up doing something drastically
different and it leaves users confused." Canonical example: `/games` filters with the shared
`FilterPanel`; the lineup's Common Ground panel is a bespoke card with none of it — same job, two designs,
because nothing told the second author. **Resolved 2026-09-23 (ROK-1659):** Common Ground now uses the
same primitive — §4.1, §6 divergence #1.

## Keeping this doc current (STRICT)

This doc is only as good as its last update. Any PR that adds or changes a colour token, a
`web/src/components/ui` primitive, a shared component used on 2+ pages, or a layout/interaction pattern
MUST, in the SAME PR:

1. Update the relevant section and inventory row here (§2/§3/§4).
2. Update `docs/design-system-tokens.md` for token changes.
3. Add or update the example on `/dev/design-system` (`web/src/dev/design-system/`).
4. State it in the PR body — see CLAUDE.md "Reference designs before coding" rule 2.

Reviewers treat a missing update as a MINOR finding. See CLAUDE.md "Reference designs before coding" rule 4.

---

## 1. Before adding UI — checklist

1. **Find the primitive.** Search §3 below, then `web/src/components/ui/`, then the de-facto shared list.
   If something with that job exists, use it.
2. **Match the pattern.** §4 gives the DO for each recurring job. Copy the DO, not the nearest file you
   happened to open.
3. **Check for an approved design target** before you draw your own — §7 below indexes every settled
   design (artifact URL, local copy, the stories that implement it); see also `CLAUDE.md` → "Reference designs
   before coding". Existing: `docs/spikes/rok-1193-lineup-ux-audit.md`, and the DEMO_MODE routes
   `/dev/wireframes/simplify` (Cycle 4 "Unify"), `/dev/wireframes/lineup`,
   `/dev/wireframes/binding-admin`, `/dev/design-system` (this document, rendered — `web/src/dev/`).
4. **Use tokens, never raw slate.** `bg-panel`, not `bg-slate-800`. Fifteen themes remap the tokens; a
   hardcoded slate breaks in all of them.
5. **If no primitive fits, say so out loud.** Put a line in the PR description: `New pattern: <what> —
   <why nothing existing fits>`. Silent invention is the failure mode this doc exists to stop.
6. **Verify in `default-dark` AND `default-light`, plus `sky` (a per-scheme override), before calling UI
   done.** Six of fifteen themes are light; a dark-only check ships a contrast bug to all of them.
   `/dev/design-system` has a scheme switcher and a side-by-side toggle for exactly this.
7. **New surface tokens go into the shared light block AND the four per-scheme light blocks** —
   `index.css:106` (`:is(light, quest-log, sky, dawn, holy, celestial)`), then `:199` `sky`, `:251` `dawn`,
   `:303` `holy`, `:355` `celestial`: those four re-declare the surface/text/edge set, so a surface token
   added only to the shared block is unthemed in them. **Scheme-agnostic accents are the exception** —
   `--color-busy`, `--color-item-level`, `--color-slot`, `--color-success`, `--color-warning`, `--color-danger`, the two
   `--color-faction-*` hues (ROK-1815) and the nine `--color-class-*` dots (ROK-1173) live in exactly
   two blocks, `@theme` and the shared light block, and inherit into the four per-scheme blocks (ROK-1586
   OQ-1). The dark defaults live on `@theme` (`:32`) and `html` (`:96`) — the root only, which is §6.8.
   **Fixed tokens are the other exception** — `--color-media-well*` (ROK-1942) and the five
   `--color-brand-*` brand colours (ROK-2346) are declared once in `@theme` and never remapped by any scheme
   (`styles/brand-tokens.guard.test.ts` fails on a second declaration).

---

## 2. Tokens

### 2.1 Colour roles

Declared in `web/src/index.css` (`@theme` block, line 32) as `--color-*`. Tailwind v4 generates the
utility from the variable name: `--color-panel` → `bg-panel`, `text-panel`, `border-panel`. Borders have
their own roles.

**Contrast guards.** `web/src/styles/semantic-tokens.guard.test.ts` checks semantic token
contrast; `raw-hue-light.guard.test.ts` checks raw Tailwind hue contrast on the light families;
`light-repaint-coverage.guard.test.ts` fails on a used raw text class with no light repaint;
`faint-decorative.guard.test.ts` holds light `--color-dim` at AA on surface, panel and overlay (and each tinted
scheme's own `--color-dim` on its own surface and panel) and
fails on any `text-faint` / `placeholder-faint` that is not `aria-hidden`. Any colour token change
MUST keep all three green — a token edit that turns one red is not done, not "acceptable regression."

| Token | Tailwind | Dark (default) | Light | Role |
|---|---|---|---|---|
| `--color-backdrop` | `bg-backdrop` | `#020617` | `#f8fafc` | Page background, behind everything |
| `--color-surface` | `bg-surface` | `#0f172a` | `#ffffff` | Cards, headers, sheets |
| `--color-panel` | `bg-panel` | `#1e293b` | `#f1f5f9` | Inset panels, inputs, chips (off) |
| `--color-overlay` | `bg-overlay` | `#334155` | `#e2e8f0` | Hover fill on panel-level surfaces |
| `--color-media-well` | `bg-media-well` | `#05070b` | `#05070b` (not remapped) | Photo / video stage (the §4.29 viewer) — near-black in EVERY scheme, declared once in `@theme` (ROK-1942) |
| `--color-media-well-foreground` | `text-media-well-foreground` | `#cbd5e1` | `#cbd5e1` (not remapped) | Copy on the media well ("Loading picture…"), 12.9:1 |
| `--color-faint` | `text-faint` | `#475569` | `#cbd5e1` | Decorative only (separators, icons), always `aria-hidden`. Never readable text (1.2–1.9:1 on every light scheme) |
| `--color-dim` | `text-dim` | `#8291a7` | `#5a697f` | Placeholders, disabled text, the quietest readable text (dark: 5.57 surface / 4.57 panel, 3.23 overlay accepted — TDB:2050, slate-500 `#64748b` was 3.75 / 3.07; light: 5.58 surface / 5.10 panel / 4.53 overlay). Tinted light schemes declare their own, darkened to AA on their own surface / panel by operator ruling 2026-10-04 (ROK-1472): sky `#4E6E8B` 5.35 / 4.64, dawn `#8A6045` 4.93 / 4.61, holy `#576E93` 5.18 / 4.62, celestial `#6D5E4B` 5.12 / 4.64, quest-log `#756247` 5.28 / 4.63 (was `#a89070` 2.75 / 2.42; darkened together with its `--color-muted` so dim stays one step lighter) |
| `--color-muted` | `text-muted` | `#94a3b8` | `#475569` | Secondary/label text (most common). quest-log declares its own, `#685640` 6.33 surface / 5.56 panel (was `#8b7355` 4.05 / 3.55; operator ruling 2026-10-04, ROK-1472). bloodmoon declares `#B48383` — 5.85 surface / 5.50 panel / 5.06 overlay / ≥4.61 on the warning and danger `/10` tints (was `#9E6060`, 3.62 on panel; operator ruling 2026-12-08, ROK-2445). Every dark scheme's muted is held at AA on its surface and panel by `web/src/styles/muted-text-aa.guard.test.ts` |
| `--color-secondary` | `text-secondary` | `#cbd5e1` | `#334155` | Body text |
| `--color-foreground` | `text-foreground` | `#ffffff` | `#0f172a` | Primary text, headings |
| `--color-edge` | `border-edge` | `#334155` | `#cbd5e1` | Default border |
| `--color-edge-strong` | `border-edge-strong` | `#475569` | `#94a3b8` | Emphasised border |
| `--color-edge-subtle` | `border-edge-subtle` | `#1e293b` | `#e2e8f0` | Hairline divider |
| `--color-busy` | `bg-busy` `text-busy` `before:bg-busy` | `#a78bfa` | `#6d28d9` | Someone is committed elsewhere in this hour (ROK-1584); lifted to AA as text in ROK-2165 |
| `--color-item-level` | `bg-item-level` `text-item-level` `border-item-level/30` | `#c180f7` | `#7a1fb0` | A character's item level (ROK-2165) — every surface except Blizzard item tooltips, which keep their quality yellow (`text-yellow-400`). Item level only; not a status |
| `--color-slot` | `border-slot` `outline-slot` | `#22d3ee` | `#0e7490` | A time someone already proposed in a poll (ROK-1587/1588) |
| `--color-faction-alliance` | `bg-faction-alliance/10` `border-faction-alliance/30` `text-faction-alliance` | `#60a5fa` | `#1e40af` | WoW Alliance — categorical, not a status: the guild hero's faction pill (`Pill tone="faction-alliance"`, ROK-1815). The label always names the faction |
| `--color-faction-horde` | `bg-faction-horde/10` `border-faction-horde/30` `text-faction-horde` | `#f87171` | `#991b1b` | WoW Horde — same rules (ROK-1815). Light is red-800 so it clears AA on every light scheme's /10 tint (red-700 fails on celestial / quest-log). Any other faction (Neutral) stays a neutral pill |
| `--color-class-{warrior,paladin,hunter,rogue,priest,shaman,mage,warlock,druid}` | `bg-class-<slug>` (via `classDotClass()` in `plugins/wow/hub/wow-member-professions.ts` — full class strings, so Tailwind emits them) | Blizzard class colours (`#c69b6d` … `#ff7c0a`) | deepened copies, ≥6:1 on `#ffffff` so the 8px dot reads at a glance (priest `#475569`, rogue `#854d0e`; operator 2026-10-29) | WoW class — categorical, never a status. ONLY the 8px decorative dot beside the class name on the Members list (`aria-hidden`; the class text stays `text-muted`). Not for text, fills or borders (ROK-1173). Unknown classes get no dot |
| `--color-success` | `bg-success` `text-success` `border-success` `ring-success` … | `#10b981` | `#065f46` | Free / confirmed / "on" / primary state (ROK-1586). Light is emerald-800 (TDB:1793, operator ruling D:1714): 7.68 surface / 7.01 panel / 6.02 own /10 tint, and AA on every tinted light scheme's own panel and tint (worst celestial 5.69 / 4.91) — `semantic-tokens.guard.test.ts` |
| `--color-warning` | `bg-warning` `text-warning` `border-warning` … | `#f59e0b` | `#92400e` | Partial agreement, needs attention, admin (ROK-1586) |
| `--color-danger` | `bg-danger` `text-danger` `border-danger` … | `#f87171` | `#b91c1c` | Conflict, destructive, "few free" (ROK-1586). Dark is red-400 so it reads as text: 5.29 panel / 6.45 surface (TDB:1770 ruling 2026-10-08; red-500 `#ef4444` was 3.89 on panel); white on a solid dark fill is 2.77:1, so a solid `bg-danger` label takes `--color-status-solid-label`. celestial and quest-log declare their own light danger, red-800 `#991b1b` — 5.25 / 5.58 on their own /10 tint (shared `#b91c1c` was 4.12 / 4.39 there; TDB:1770) |
| `--color-status-solid-label` | never written directly — `index.css:858-869` paints it on `bg-success` / `bg-warning` / `bg-danger` + `text-white` | `#0f172a` | `#ffffff` | The label on a SOLID status fill (TDB:2052, ruling 2026-10-08): dark 7.04 / 8.31 / 6.45:1 (white was 2.54 / 2.15 / 2.77), light 7.68 / 7.09 / 6.47:1. A custom property, so a scoped `data-scheme="light"` subtree under a dark root pairs its light fills with white |

**The accent rows** (`@theme` `index.css:50-66`, shared light block `:118-130`) are declared in those two
blocks only — see checklist item 7. The dark values are the Tailwind shades they replaced
(emerald-500 / amber-500 / red-500). The light values are darker than the `-600` the old
`.text-*-400` overrides use, because `-600` fails WCAG AA for small text: on `#ffffff`
success `#065f46` (emerald-800, TDB:1793) is 7.68:1, warning `#92400e` (amber-800) 7.09:1, danger `#b91c1c` (red-700) 6.47:1
(`web/src/styles/semantic-tokens.guard.test.ts` recomputes these and fails below 4.5:1 — for warning and
danger also on the panel, the JourneyHero card and their own `/10` tint over the panel — and pins the
two-block declaration of success/warning/danger/busy). The opacity modifier works at any alpha
(`bg-success/10`, `border-warning/30`, `bg-danger/50`) — Tailwind compiles it to
`color-mix(in oklab, var(--color-X) N%, transparent)`, so there is no per-alpha light rule to forget. A
hand-built value that must match a class (a gradient half, an inline style) uses the same spelling,
including `in oklab` — `components/features/game-time/phone/week-strip.fills.ts` is the reference.

**Themes.** Fifteen schemes (`web/src/stores/theme-registry.ts`). `data-scheme` on `<html>` swaps every
value — except `quest-log`, applied via `data-variant` (`theme-helpers.ts:53,76-82`; tokens at
`index.css:1296`). Light family: `default-light`, `quest-log`, `sky`, `dawn`, `holy`, `celestial` (shared
block `index.css:106`, plus per-scheme re-overrides `:199` `sky`, `:251` `dawn`, `:303` `holy`, `:355`
`celestial` — see checklist item 7). Dark family: `default-dark`, `space`, `underwater`, `obsidian`,
`ember`, `arctic`, `bloodmoon`, `forest`, `fel`. Every colour must be a token or a §2.2 accent hue — a raw
hex is a bug in 14 of the 15 themes.

**The two families are not symmetric:** light tokens sit on *unqualified* `[data-scheme=...]` selectors
and therefore cascade into nested scopes, while the dark tokens are declared on `@theme` (`:32`) and
`html` (`:96`) only — root-only, so a scoped dark wrapper inherits whatever the root is (§6.8). Root-only
either way: `color-scheme` (`:617-631`), page background (`:633`, `:640`), quest-log parchment (`:1356`,
`:1369`) — full list in `docs/design-system-tokens.md` §4.

### 2.2 Accent hues (raw Tailwind, deliberate)

**Success, warning and danger are tokens** (§2.1, ROK-1586). **Every other accent is still a raw Tailwind
hue** used by convention, with per-theme contrast fixes in `index.css` (light overrides from `:680`, plus
`.badge-overlay` for badges over imagery). As of ROK-1586 only the journey hero, the week strip and the
week-cell marks use the tokens (FeedbackDialog's inline `var(--color-danger, #ef4444)` fallback is gone —
its error is now a `role="alert"` `text-danger` line, ROK-1651); the rest of the app is unmigrated (see
`TECH-DEBT-BACKLOG.md`, 2026-09-22).

- **DO** use `bg-success` / `text-warning` / `border-danger` when the colour carries a *meaning*. A
  scheme repaints the token; it cannot repaint `bg-emerald-500`.
- **DO** use raw hues for *categorical* accents — a genre badge, a chart series, a wireframe
  BEFORE/AFTER — where the colour promises nothing.
- **DON'T** hardcode a hex or `rgba(255,255,255,…)` in chart **chrome** (tooltip box, title, value lines,
  cursor, axis, grid). Spread `chart-chrome.ts` (§3.1, ROK-1937) — a navy `#0f172a` tooltip with no
  `itemStyle` rendered black values on navy, and dark-on-dark titles in every light scheme. Only
  *categorical* series fills/strokes stay raw hues.
- **DO** paint a chart series whose colour *means* an outcome with the semantic token, not a hue:
  attended `var(--color-success)`, late `var(--color-warning)`, no-show `var(--color-danger)`
  (`GameBreakdownChart`, ROK-1938). recharts takes `var(--color-…)` as an SVG `fill`/`stroke`, so the
  series repaints with every scheme.
- **DO** put the opacity modifier on the token (`bg-success/10`, `border-warning/30`): it works at any
  alpha. The raw hues only have light mappings for the alphas hand-listed in `index.css` —
  `bg-amber-500/70` had none; `bg-warning/70` needs none.
- **DO** mix an accent token toward `--color-foreground` when it is small **text** on a raised surface
  (`--color-overlay` / `--color-faint`) where the bare token misses 4.5:1 — e.g. dark `--color-busy` is 3.8:1 on
  overlay. `color-mix(in srgb, var(--color-busy) 55%, var(--color-foreground))` lightens it on dark and darkens it
  on light, so one rule clears AA in both families (Quest Prep XP, ROK-2183). Pick the highest % that still holds on
  the hover surface; keep fills and borders on the bare token.
- **DON'T** tokenise a **solid accent button fill.** `bg-emerald-600` / `bg-red-600` stay raw because
  `index.css` keys two light-family rules to those class names: the forced-white label (`index.css:840-848`)
  and, for `bg-emerald-600`, the primary repaint — emerald-700 `#047857` (5.48:1 under the white label) with
  an emerald-800 `#065f46` hover (7.68:1) on any element that also carries `hover:bg-emerald-500` /
  `hover:bg-emerald-700`, and an emerald-900 `#064e3b` pressed fill (9.72:1) on any element that carries an
  `active:bg-*` class — the unlayered repaint otherwise beats Tailwind's `active:` and the press never shows
  (`:871-890`; operator ruling 2026-10-04, ROK-1472; `primary-fill-light.guard.test.ts`).
  Both rules are unlayered, so they skip a disabled / `aria-disabled` element that carries its own
  `disabled:bg-*` / `aria-disabled:bg-*` — otherwise they beat Tailwind v4's `@layer utilities` variant and
  that button paints enabled-green. An opacity-only disabled or `loading` primary keeps the fill and fades.
  quest-log's `!important` gold rules use the same skip. The hover sits in `@media (hover: hover)`.
  A token fill gets neither. The journey hero's CTA keeps `bg-emerald-600` for exactly this reason
  (`JourneyHero.tsx:173-175`).
- **Text on a `bg-success` fill is `text-white`, not `text-foreground`.** `bg-success` is not in the
  forced-white list, so `text-foreground` would turn `#0f172a` on the six light schemes; `text-white` is
  what the dark family already paints, and the light fill (`#065f46`, white 7.68:1) is darker than the dark one, so the
  label only gains contrast there (`JourneyHero.tsx:163`). This is the one
  exception to the `design-system-tokens.md` §1 "use `text-foreground` on a solid accent" rule.
- **Hover on a solid status fill is the same token at `/90`** (`bg-danger hover:bg-danger/90`, `bg-warning hover:bg-warning/90` — the retired `HeroNextStep` aborted / privacy actions, TDB:1770 S6). The label stays on `--color-status-solid-label` because `index.css` matches the `bg-*` utility, and a 10 % lift over the panel keeps every scheme's label ≥ 4.5:1; do not reach for a lighter shade (`-400`) or a tint (`/20`) — those are the soft-button idiom, not the solid one.
- **DON'T put `text-white` on a raw `bg-emerald-500` / `bg-amber-500` / `bg-cyan-500` (any `/NN`) or `bg-cyan-600`.** None is
  repainted on the light schemes and white measures 2.2–3.6:1 on them (the `/games` "Best Price" chip was
  2.3:1, "You own" 2.34:1). Status chips use `bg-success` / `bg-warning` + `text-white` (`PriceBadge`, `OwnerBadge`,
  `WishlistBadge`, the rating chip); a cyan CTA that must read the same in both families is `bg-cyan-700 hover:bg-cyan-800 text-white` (white 5.28 / 7.22:1; "Schedule a Game", TDB:2050 — `text-foreground` there would go `#0f172a` on light, 3.38:1); a cyan chip is solid `bg-cyan-500` / `bg-cyan-600` + `text-foreground`
  (`YouOwnBadge`; `#0f172a` on light, 7.55:1); `brand-fill-forced-white.guard.test.ts` fails the pairing.
- **Exempt:** `computeHeatmapBg` — an alpha that encodes data cannot be a class. Same for the community
  insights `TemporalHeatmap`'s `rgba(34,197,94,a)` activity alpha.
- **A highlighted cell on a data-shaded grid is an inset ring, never a new fill.** The community "When the
  Community Plays" heatmap marks each weekday's peak hours with `PEAK_MARK` (`ring-2 ring-inset ring-foreground`,
  `components/insights/community/temporal-heatmap.utils.ts`, ROK-1936): `foreground` contrasts with every
  green shade in both families, and `ring-inset` paints inside the cell so the grid keeps its size on a phone.
  The cell's `title` carries the label ("Sat 9pm · 17 sessions"); the shade stays the data.
  Keyboard focus on such a cell is an outline (`focus-visible:outline-2 focus-visible:outline-offset-1
  focus-visible:outline-success`), not a ring, so a focused peak keeps its mark.

**Semantic-hue ratchet (TDB:1770, ROK-1586).** `web/src/styles/semantic-hue.guard.test.ts` counts every raw
`emerald` / `green` / `amber` / `yellow` / `red` / `rose` utility (`text-` `bg-` `border-` `border-{t,r,b,l,x,y,s,e}-`
`shadow-` `ring-` `fill-` `stroke-` `from-` `to-` `via-` `divide-` `outline-` `accent-` `placeholder-` `decoration-`,
any shade, any `/NN`) per shipped
`.ts` / `.tsx` under `web/src` — `*.test.*`, `*.spec.*`, `web/src/test/**` and `web/src/dev/**` excluded, comments
stripped by `web/src/test/strip-comments.ts` — against `semantic-hue.baseline.json` (`{path: count}` plus `__total`,
which must equal the sum). It works like the form-primitives guard (§4.11): a file not in the baseline fails, a
count above its baseline fails, and a count **below** it fails with "lower baseline for <path> to N", so a
conversion locks in its gain in the same commit. After converting, run `node web/scripts/semantic-hue-baseline.mjs`
(Node ≥ 22.18 — it imports the guard's own counter, `semantic-hue.count.ts`): it lowers counts and drops emptied
entries, and refuses a rise or a new file. `--init` rewrites from scratch and refuses while a baseline exists unless
`--force` is added — use `--init --force` only when the counted set itself changes, and say so in the PR. A file whose hues are **categorical by design** (WoW item quality,
tooltip and faction colours) is named with a one-line reason in `semantic-hue.categorical.json`; only a listed file
may enter the baseline, it keeps but never raises its count, and an entry whose file has no raw hue left fails as
stale. Solid accent button fills (above) stay in the baseline unannotated. **KPI:** `__total` — 1111 raw sites by
grep on `212790e4d`, 1092 once comments are stripped (the S0 baseline), 1039 after S0 moved the status pills (`LineupStatusBadge`,
`AttendanceTracker`, the three `PluginCard`s, `TiebreakerBadge`, `ConfirmationPill`) onto `bg-<token>/10` tints,
then **1061** once S0's review widened the counted set to the prefixes listed above (directional borders and
`shadow-` were added; +22, a definition change, not a regression — compare totals only under the same set).

Measured `bg-*` use in `web/src/components` (`grep -rhoE "bg-<hue>-[0-9]+" web/src/components
--include='*.tsx'`, excluding tests):

| Hue | Count | Means |
|---|---|---|
| `emerald` | 280 | Primary action, success, "on"/active, brand |
| `red` | 104 | Danger, destructive, BEFORE/wrong in wireframes |
| `amber` | 92 | Warning, admin, and the **chip-on** state (`bg-amber-500/10 border-amber-500/30 text-amber-300`) |
| `blue` / `indigo` | 58 / 22 | Secondary CTA, informational |
| `cyan`, `purple`, `yellow`, `green` | ≤14 each | One-off categorical accents — do not add more |

Alpha-on-token is the house style for tinted surfaces: `bg-emerald-500/10` over `bg-panel`, border
`border-emerald-500/30`. Solid fills (`bg-emerald-600`) are mainly buttons; the few badges, dots and toggle
tracks that use it step to emerald-700 on light with the buttons (§4.12).

**Dark shade vs light shade.** You write ONE class and `index.css` repaints it for the six light schemes:
text `-300`/`-400` → a `-700`…`-800` shade (`:692-711`), tinted fills → a `-100` wash (`:732-760`), borders → a `-300`
(`:784-799`); solid fills keep their hue with the label forced white on light (`:840-848`) — except the primary
`bg-emerald-600`, which steps to emerald-700 `#047857` with a darker emerald-800 `#065f46` hover on light
(`:871-889`, ROK-1472 ruling 2026-10-04; a disabled button with its own `disabled:bg-*` keeps that paint), and
`bg-cyan-600` / `bg-cyan-500` (white is 3.62 / 2.37:1 on them), whose `text-foreground` label is forced to `#0f172a` (4.93 / 7.55:1; dawn's own
foreground was 4.42:1; `brand-fill-forced-white.guard.test.ts`) — and `.badge-overlay` (`:793-818`) opts cover-art badges out (raw classes by a per-class restore, the `success` / `warning` / `danger` tokens by a `--color-*` pin on the overlay — TDB:2480) — only badges ON the art (the desktop event card's cover); a chip on the themed surface never carries it (`badge-overlay-art-only.guard.test.ts`, ROK-1472). Every text repaint — and its `/60`–`/80` opacity variants
and `hover:` rules — clears 4.5:1 on EVERY light scheme's own surface, panel and the hue's `-500/10` chip tint over
that panel. Celestial's `#e4ddd0` panel is the binding case, so red, emerald, purple, indigo and teal repaint one step past
the token values (red-800 `#991b1b`, emerald-800 `#065f46`, violet-700 `#6d28d9`, indigo-700 `#4338ca`, teal-800 `#115e59`);
`text-gray-400` paints gray-700 `#374151`, except inside a fixed `bg-gray-900` panel where `:828-838` keeps gray-400 (and the raw green / blue / purple / yellow-400); the opacity
variants carry the AA alpha floor (red `.9`, amber `.95`). `web/src/styles/raw-hue-light.guard.test.ts` parses each
light scheme's surface/panel out of `index.css` and enforces it (ROK-1586). Still prefer
`text-success` / `text-warning` / `text-danger` for new semantic text.

**Every used class is covered (ROK-2338).** `web/src/styles/light-repaint-coverage.guard.test.ts` scans shipped
markup (`web/src` minus `dev/` and tests) and FAILS on any dark-first raw text class — `[variant:]text-{hue}-{50…600}[/alpha]`,
accents and neutrals alike — that has no light `color:` repaint of that exact class. A `hover:` / `group-hover:` use needs
its own repaint (the plain one is unlayered and freezes the hover state). Repaints added by ROK-2338: `text-gray-300` / `-500`,
`text-green-300`, `text-purple-300`, `text-violet-300` / `-400`, `text-sky-300`, `text-orange-400`, `text-rose-400`,
`text-fuchsia-400` (LIVE badge), `text-yellow-300` / `-600`, seven `hover:` and three `group-hover:` rules; the fixed-dark
tooltip keeps gray-300/500, orange-400 and yellow-300/600 at their dark shades. The same guard fails on raw neutral chrome
— `bg-{zinc,slate,neutral,stone}-700…950` and any `fill-`/`stroke-` neutral: use `bg-panel` / `bg-overlay` / `fill-panel` /
`fill-overlay` / `fill-dim` / `stroke-faint` (the lineup skeletons, the "+N" avatar disc and the events empty-state
calendar moved to these). On the event detail roster, the light `.badge--green` / `.badge--indigo` and the group `h3`
headers are repainted in `event-detail-page.css`.

**Crest-palette exception (ROK-1814).** A guild's preset crest is *data the guild chose*, not UI chrome, so
its colours are the one sanctioned fixed hex in the app: `GUILD_CREST_PALETTE` in
`packages/contract/src/guild-crest.schema.ts` (12 heraldic colours, stored by id so the hex can be retuned).
`HubCrest` paints the preset's background and emblem from it with an inline `style` and the same colours in
every scheme — a gules-and-or crest is gules-and-or on all fifteen themes.

- **DO** read crest colours only from `GUILD_CREST_PALETTE` via the stored palette id.
- **DON'T** extend the exception to anything around the crest: the frame (`border-edge-strong`), the empty
  state, the initials/shield fallbacks and the picker chrome are tokens and must repaint. No other feature
  may cite this exception for a hardcoded colour.

> **Full shade-pair table:** `docs/design-system-tokens.md` §1 — or `/dev/design-system`
> → *Accent hues*, where every row paints in the class it documents and the "Side by
> side" toggle shows both families at once.

### 2.3 Game-time widget tokens

`--gt-widget-bg`, `--gt-widget-border`, `--gt-split-bg`, `--gt-hover-glow`,
`--gt-proximity-line`. Declared on `html` (`index.css:96`), re-declared per theme. They exist because the
game-time grid paints via **inline styles** computed per cell, where Tailwind classes cannot reach. Note
`--gt-proximity-line` is a bare RGB triple, used as `rgb(var(--gt-proximity-line) / <a>)`. Game-time grid
only.

### 2.4 Type scale

Fonts: `Inter` body (set on `body`, line 596), `.font-display` → `Cinzel` (`index.css:604`), plus
`MedievalSharp` / `Uncial Antiqua` inside the quest-log theme only. Loaded from Google Fonts at the top of
`index.css`.

`text-sm` is the **default** (body, labels, buttons, rows); `text-xs` for hints, metadata and badges;
`text-lg` for section/modal headings; `text-base` for mobile form inputs only (stops iOS Safari zoom);
`text-xl` for sub-page titles; `text-2xl` for hero numbers; `text-3xl` for the page `<h1>` and nothing
else. Measured counts: `docs/design-system-tokens.md` §5.

Weights: `font-medium` (364) for labels and chips, `font-semibold` (213) for headings, `font-bold` (48)
for page titles, badge counts and emphasis, `font-mono` (8) for numeric readouts next to a slider. There
is no `font-light`.

### 2.5 Spacing, radius, elevation

- **Gap ladder:** `gap-2` (251) is default, `gap-3` (145) for looser rows, `gap-1` / `gap-1.5` inside
  chips and badges, `gap-4` / `gap-6` between sections. Padding follows: `p-3`/`p-4` for cards, `px-3
  py-2` for inputs and buttons, `px-2 py-0.5` for pills.
- **Radius:** `rounded-lg` (394) is the default for cards, panels, inputs and buttons. `rounded-full`
  (192) for chips, pills, avatars and count badges. `rounded-xl` (61) for hero/large surfaces.
  `rounded-md` (57) for small inputs. Avoid `rounded-2xl` (1 use).
- **Elevation** is border + tint, not shadow. `.glass-card` (`index.css:610`) is the one blurred surface;
  `.glow-emerald` / `.glow-indigo` (`index.css:908,916`; vars at `:472-473`) glow a primary action. Themes
  restyle these — never reimplement them inline.
  - **Light / Dark:** dark separates with border + surface step; light adds the shadow it needs
    (`:898-908`, `:630-638`). `bg-panel` / `.glass-card` give you both; a hand-rolled `shadow-lg` adapts
    to neither. Detail: `design-system-tokens.md` §2.
- **Tap targets:** `min-h-[44px]` on anything touchable (WCAG 2.5.5 / Apple HIG). The form
  primitives build it in — `form-classes.ts` (fields stay 44px below `lg`), `slider.tsx` (an `h-11` hit
  area in a 44px row), `checkbox.tsx` (the whole label row is the target) — so a filter body such as
  `pages/games/coop-filter-controls.tsx` gets it by composing them rather than restating it.
  A dense control that must not grow its row takes the target as a transparent `::before` instead of a
  bigger box (ROK-2344, `icon-button-classes.ts`): `HIT_OVERLAY_44` always (`IconButton hitArea="overlay"`),
  `TOUCH_HIT_44` on `pointer: coarse` only — the event roster's name links, the `/games` card
  player-count / owners badges and the Twitch row's inline "Unlink" text action (ROK-2411; `UNLINK_ACTION_CLASS` in `plugins/twitch/twitch-verify-control.tsx` — a `Button variant="bare"` underlined `text-secondary` word inside a hint line, always behind `useConfirm`; sample: `/dev/design-system` → Primitives → "Inline text action — Unlink", ROK-2430). The overlay spills (44px − control size) / 2 past each side (12px for
  a 20px badge, 10px for a 24px name link). It must cover no neighbouring control: on `pointer-coarse`
  leave at least that spill as gap to a plain neighbour, and the sum of both spills between two
  overlaid neighbours (`/games` badge rows: `pointer-coarse:gap-y-6`; roster entries:
  `pointer-coarse:space-y-3`/`space-y-5`). `HIT_OVERLAY_44` spills on every pointer, so its gap is unconditional
  (lineup invitee pills, 30px with a 24px remove ×: `gap-y-4`, since two stacked overlays need 44 − 30 = 14px). No `overflow-hidden` ancestor may sit closer than the spill.
  `tap-targets.smoke.spec.ts` checks the overlay's corners with `elementFromPoint`. Never a vertical
  negative margin on a 44px box to fake the same thing.

### 2.6 Motion

- `transition-colors` (348) is the default and covers hover/active states. `transition-all` (45) only
  where size or position also moves, `transition-transform` (15), `transition-opacity` (11).
- Springs are named CSS variables: `--spring-smooth` / `--spring-bounce` — cubic-bezier on `:root`
  (`index.css:449-452`), upgraded to `linear()` easing inside `@supports` at `:456-469` (older browsers
  get the fallback). `@keyframes modal-spring` (473) and `drawer-slide` (486) are the entrance animations
  for `Modal` and `BottomSheet`.
- A global rule scales `button:active, a:active, [role="button"]:active` to `0.97` — you get press
  feedback for free; do not add your own.
- **Theme switches snap (ROK-2451).** A global `*` rule crossfades colour/background/border for 150 ms, so
  `stores/theme-snap.ts` → `snapThemeSwitch` wraps every theme write (OS light/dark change and a picker
  choice) with `data-theme-switching` on `<html>` for one painted frame; `index.css` sets
  `transition: none !important` under it, so the page repaints at once. Never key a transition on a theme
  change; it would be cut by this rule.
- `@media (prefers-reduced-motion: reduce)` flattens every spring and animation. Any new animation must
  survive that block being applied.

### 2.7 Theme particles

`components/ui/ThemeParticles.tsx` + `theme-particles.{config,effects,helpers,tick}.ts` — canvas ambient
particles and per-theme background effects — the only three `bgEffect`s are `aurora` (arctic, `:27`),
`lava` (ember, `:33`) and `sun` (**dawn**, `:81`). Ten of the fifteen schemes have a `CONFIGS` entry;
`default-dark`, `default-light`, `quest-log`, `sky` and `obsidian` do not, and `forest` has an entry but
no `bgEffect`. `pointer-events: none`, respects reduced motion, height-capped to document content.
Mounted once at app level — never a second instance, and root-only: a scoped preview cannot show it.

---

## 3. Component inventory

### 3.1 `web/src/components/ui/` — the shared primitives

| Component | What it is | Use when | Key props |
|---|---|---|---|
| `filter-entry.tsx` → `FilterEntry`, `FilterEntryTrigger` | **The** filter entry point — the funnel standard (§4.1, ROK-1659). Pairs `FilterPanel` with the right opener for the viewport: `FilterEntryTrigger` renders the toolbar funnel at ≥1024px and nothing below it; `FilterEntry` renders the inline panel at ≥1024px and the `FilterFab` + `BottomSheet` below. Pages build on this, not `filter-panel.tsx` directly. | Any list/grid filtering, anywhere — `/games`, Common Ground, Calendar | `activeCount`, `isOpen`, `onOpenChange`, `onClearAll`, `children`, `stackAboveCreate`, `describeCount`; trigger: `activeCount`, `isOpen`, `onOpenChange`, `describeCount` |
| `filter-panel.tsx` → `FilterPanel`, `FilterPanelTrigger` | The lower-level pieces `filter-entry.tsx` composes: `FilterPanel` is the inline collapsible panel ("Filters" + "Clear all", scrolls internally past `max-h-[500px]`) that becomes a `BottomSheet` below `DESKTOP_MQ`, and closes on Escape with focus returned to the trigger (§4.1); `FilterPanelTrigger` is the bare 44px funnel button. Reach for these only when `FilterEntry` doesn't fit. | Building a new filter entry point, or reading how one works | `activeFilterCount`, `onClearAll`, `isOpen`, `onToggle`, `onClose`, `children`; trigger: `activeCount`, `isOpen`, `onClick`, `describeCount` |
| `filter-fab.tsx` → `FilterFab` (+ `fab-position.ts`) | The Filters FAB (§4.1, ROK-1659): 56px round, `right-4` (`md:right-5` from 768px, centred over the feedback button), `lg:hidden`, neutral tone (`bg-surface border-edge-strong`) with the active-filter badge. Portaled to `document.body` so a sticky toolbar's stacking context never traps it. Normally reached through `FilterEntry`, not mounted directly. | Phone/tablet filter entry, below 1024px — it renders `[data-filter-fab]`, so `:root:has([data-filter-fab])` makes `--filter-fab-clearance` pads a host page past it (ROK-1889, §4.1) | `activeCount`, `isOpen`, `onClick`, `stackAboveCreate` (lifts it above a page's create `FAB` — `fab-position.ts`), `describeCount` |
| `filter-count-badge.tsx` → `FilterCountBadge` | The active-filter count badge shared by `FilterPanelTrigger` and `FilterFab`: solid `bg-success` pill, renders nothing at 0, count re-exposed via `aria-describedby` since both openers are named "Filters". | Never mounted directly — internal to `filter-panel.tsx` / `filter-fab.tsx` | `count`, `id`, `describe` (screen-reader wording override, defaults to `describeActiveFilters` (in `filter-count-badge.helpers.ts`, with the `DescribeFilterCount` type) → "N active filters"; the calendar passes `describeHiddenGames` → "N games hidden"), `offset` (`'fab'` 4px corner inset for the 56px FAB, default; `'trigger'` 6px for the 44px toolbar funnel) |
| `button.tsx` → `Button` (ROK-1646) | **The** button. Nine painted variants — `primary` (`bg-emerald-600`; on light `#047857` with a darker `#065f46` hover, §6.10), `secondary` (`bg-panel border-edge`), `ghost`, `destructive` (`bg-red-600`), the two brand variants `discord` / `steam` (ROK-2346 — fixed `--color-brand-*` tokens, white label, §4.11), and three soft tints of one shape (`/10` tint, token label, `/30` border, `/20` hover): `destructive-soft` (`danger`), `warning-soft` (`warning` — Restore, Pause, Hide) and `success-soft` (`success` — Resume, Run now, Unhide). Tint a button with a variant, never colour classes in `className` — `Button` has no tailwind-merge — one disabled treatment (`opacity-50`), a `success` focus ring. `type` defaults to `"button"`. A tenth variant, `bare` (ROK-1774), drops the padding, 44px minimum, radius, fill and border (it ignores `size`, `iconOnly` and `brandColor` paint) and keeps only inline-flex layout, the `success` focus ring and the disabled treatment — the caller's `className` supplies the rest. | Every action button. The legacy global `.btn` / `.btn-sm` / `.btn-primary` / `.btn-secondary` / `.btn-danger` / `.btn-warning` classes are **retired** (ROK-2340 — `.btn-primary` was a hardcoded violet gradient); `styles/global-buttons.guard.test.ts` fails on any stylesheet or source string that brings one back. Link-styled actions stay `<Link>`. A real `<a>` that must look like a button — an external-scheme hand-off a router `<Link>` can't express, e.g. the `webcal:` "Open in calendar app" anchor (ROK-1599) — takes `buttonClass({ variant, size })` from `button-classes.ts`; never copy the variant classes by hand. A row action menu is `role="menuitem"` ghost / `destructive-soft` rows (§4.11). `bare` ONLY for an inline icon/glyph control inside a dense surface — e.g. the 16px calendar layer marker glyph (`LayerGlyph`) — where a 44px target would steal neighbouring clicks; it must still carry an accessible name (`aria-label`) and keep the visible focus ring (never add `focus-visible:ring-0` / `outline-none` without a ring). Not a way to restyle a normal button. | `variant` (default `primary`; `bare` as above), `size` `md`/`sm`/`lg` (44px below `lg`; `sm` is 36px from `lg`), `loading` (sets `aria-busy` + `aria-disabled` — not native `disabled`, so focus stays — swallows clicks and form submits, keeps the width), `loadingLabel`, `fullWidth`, `iconOnly` (TypeScript then requires `aria-label`), `brandColor` (ROK-1655 — a runtime/provider fill only; its label is white or `#0f172a`, whichever has the higher contrast on the fill, on every scheme — ROK-1472, §4.11), forwarded ref, all `ButtonHTMLAttributes` |
| `icon-button.tsx` → `IconButton` (ROK-2344) | **The** icon-only button (promoted from `SheetTitleRow`'s `ICON_BUTTON`). The outer `<button>` is a transparent pad with a **44×44 minimum hit area at every size**; `size` sets only the visual chip inside it — `xs` 24px (dense steppers: the game-time `SelectedBlockInspector` ±), `sm` 32px (banner dismiss, list-row remove, back), `md` 44px (header menu, drawer close, toolbar arrows). Paint mirrors `Button` (`ghost` default, `secondary`, `primary`, `destructive`, `destructive-soft`) plus `ghost-danger` (ghost with a `danger` hover — the lineup invitee remove ×) and reacts to the pad through `group-hover`; `on-fill` inherits the label colour of a solid banner it sits on and tints with `bg-current/20`. `Button`'s focus ring (on a 2px transparent offset) and disabled treatment; `type` defaults to `"button"`. `hitArea="overlay"` keeps the box at the visual size and puts the 44×44 target on a transparent `::before` (§2.5 Tap targets) — the connectivity / Steam-nudge banner dismiss and the invitee remove ×, whose rows must not grow. Rendered on `/dev/design-system` (Primitives → IconButton). | Every control whose only content is an icon or glyph — dismiss ×, close, back ‹, prev/next arrows, steppers. In a dense row use `hitArea="overlay"` rather than a vertical negative margin on the pad; a horizontal gutter pull (`-mr-2`) on the pad stays fine. A control with a text label is a `Button`; `Button variant="bare"` stays for a sub-44px glyph where a full pad would steal neighbouring clicks (the 16px calendar marker). | `aria-label` (**required** by the type — no switch to forget), `variant`, `size` `xs`/`sm`/`md`, `hitArea` `pad` (default) / `overlay`, forwarded ref, all `ButtonHTMLAttributes` except `children` (the icon, `aria-hidden` inside the visual) |
| `stretched-action.tsx` → `StretchedAction` (TDB:1949) | The whole-card action of a clickable card that holds its own controls (§4.2): a native `<button type="button">` with no content and no fill, `absolute -inset-px cursor-pointer rounded-lg` + `FOCUS_RING` on `ring-offset-2 ring-offset-surface`. `-inset-px` also covers the frame's 1px border, so a click there fires the action; the offset keeps the focus ring off a frame's own `ring-2` (RosterSlot's current-user glow), where a flush ring would vanish. Not `Button`, whose `relative inline-flex`, 44px minimum, padding and label span fight an invisible overlay. | A card with its own link / Remove button whose frame is also clickable (`RosterSlot`). Render it as the `relative` frame's FIRST child | `label` (the accessible name — keep any visible verb in it, WCAG 2.5.3), `onClick`, every other button attribute except `type` / `className` / `children` / `aria-label` / `aria-labelledby` (`label` is the only accessible name), forwarded ref |
| `field.tsx` → `Field` (+ `field-context.ts` → `useFieldControlProps`) (ROK-1646) | Label + hint + **inline** error + required marker around one control. Generates the id, renders `<label htmlFor>`, and hands `id` / `aria-describedby` / `aria-invalid` / `aria-required` to the control through context — nested controls included. Error is `<p role="alert" className="text-danger">`. | Every labelled form control. Validation errors go here, not in a toast (§4.8). | `label`, `hint`, `error`, `required`, `hideLabel` (`sr-only`), `id`, `className` |
| `input.tsx` → `Input` (ROK-1646) | The text input on the shared field frame (`form-classes.ts`). | Any single-line text/email/number/password field | `Omit<InputHTMLAttributes,'size'>` + `fieldSize` `md`/`lg`/`sm`, `invalid`, `leading` (icon, adds `pl-10`), `trailing` (interactive, adds `pr-14` so text clears a 44px button) — on `fieldSize="sm"` both are restated at `lg:` (`lg:pl-10` / `lg:pr-14`), because `sm`'s `lg:px-2` otherwise outranks them from `lg` up and the text runs under the icon, `mono`, `success` (a confirmed value — `data-success` + `data-[success=true]:border-success`, which outranks `border-edge` without tailwind-merge; ignored while invalid; ROK-1701 claim code + matching confirm password), `locked` (ROK-2411: a value bound elsewhere — a verified Twitch channel — that changes only through its own action; native `readOnly`, dashed border, no fill via `data-locked` + `data-[locked=true]:` variants; with `trailing` it reserves `pr-28` for a `StatusChip` instead of the 44px button's `pr-14`), forwarded ref. `type` `date` / `time` / `datetime-local` / `month` / `week` also get `min-w-0 appearance-none` + a left-aligned value, so iPadOS's native control can't overflow a grid cell (ROK-1690) |
| `password-input.tsx` → `PasswordInput` (ROK-1655) | `Input` with a trailing 44px `Button ghost sm iconOnly` that flips `type` between `password` and `text`, named "Show <label>" / "Hide <label>", with `aria-controls` on the input. `label` names only the toggle — the input is named by its `Field` (or an `aria-label`). | Every password / secret field (login, first-run admin, API keys) — never `Input type="password"` plus a hand-rolled eye button (§4.11) | `label`, `revealed` + `onRevealedChange` (controlled — one "Show passwords" `Checkbox` driving several fields), every `Input` prop except `type` / `trailing`, forwarded ref |
| `select.tsx` → `Select` (ROK-1646) | The native `<select>` on the shared field frame: `appearance-none pr-9` + a `text-muted` chevron. On `fieldSize="sm"` the chevron room is restated as `lg:pr-9`, because `sm`'s `lg:px-2` otherwise outranks the bare `pr-9` from `lg` up and the value runs under the chevron (the same restatement `Input` makes for `leading` / `trailing`). | Any pick-one-from-a-list field (stays native — no custom listbox) | `Omit<SelectHTMLAttributes,'size'>` + `fieldSize`, `invalid`, `placeholder` (empty-value first option; pair with `value=""`), `wrapperClassName` (default `w-full`), forwarded ref |
| `textarea.tsx` → `Textarea` (ROK-1646) | Multi-line field on the shared frame with an optional counter (the shared `CharCounter`, ROK-1868: `n/max`, `text-xs text-dim`, always visible, joined to `aria-describedby`; not live — an `sr-only` polite region says "N characters left" only in the last 10% of `maxLength`, at most 20). | Reasons, descriptions, notes, feedback | all `TextareaHTMLAttributes` + `invalid`, `fieldSize` `md`/`lg`/`sm`, `showCount` (needs `maxLength`), `resize` `'y'` (default) / `'none'`, `locked` (ROK-2458 — the `Input` `locked` look extended to multi-line text another part of the app writes, e.g. the guild Message of the Day preview while it follows events: native `readOnly`, dashed border and no fill via `data-locked` + `data-[locked=true]:` variants, no resize handle, and the box grows to fit its text — `field-sizing: content` plus a `scrollHeight` fallback re-run on width changes — so it never clips or scrolls, at 375px too; the counter still shows), forwarded ref |
| `char-counter.tsx` → `CharCounter` (ROK-1868) | The `n/max` readout (`text-xs text-dim`; `text-danger` over `max` or when `invalid`) plus a separate `sr-only` polite region that says "N characters left" in the last 10% of `max` (at most 20) and "N characters over the limit" past it. Returns a fragment; the visible readout is NOT live | Any length-limited field — `Textarea showCount` uses it; the Markdown editor counts source length with it. Never hand-roll a counter | `id` (join to the control's `aria-describedby`), `length`, `max`, `invalid?`, `testId?` (default `char-count`; live region `${testId}-live`) |
| `checkbox.tsx` → `Checkbox` (ROK-1646) | Native checkbox, `w-5 h-5 accent-success`, success focus ring. With `label` the whole `<label>` row is the 44px target and the name is the label text alone. | Any boolean in a form or a multi-select list. A single on/off setting is a `Switch`. | `label`, `description` (→ `aria-describedby`), `indeterminate` (sets the DOM property → mixed), `invalid`, all input attributes, forwarded ref. In a `Field`, omit `label` — context wires it |
| `radio-group.tsx` → `RadioGroup` (ROK-1646) | Native radios sharing one `name` in a `<fieldset role="radiogroup">` named by its legend — the browser's Tab/arrow model. `list`: a 44px row per option. `segmented`: `sr-only` radios in a `bg-panel border-edge rounded-lg` track, ON = `bg-overlay border-success text-foreground`, OFF = `text-muted` on a `border-transparent` (no shift); the full-strength `success` border is the ON indicator (WCAG 1.4.11: ≥4.06:1 on `bg-panel` in all 15 themes — `bg-overlay` alone is 1.13:1 in default-light, ROK-1688); the focus ring sits on `ring-offset-2 ring-offset-panel` so focused-and-ON shows two edges; the track `flex-wrap`s, so a set wider than its container takes a second row instead of overflowing it. `swatch` (ROK-1814): a wrapping `gap-2` grid of visual cells — each option's `swatch` node fills a `border-2 border-edge rounded-lg` cell sized by `optionClassName`, the radio is `sr-only` with a string `label` as its `aria-label` + the cell's `title`, ON = full-strength `border-success`, focus = `ring-success` on `ring-offset-panel`. | One choice from 2–6 options. `segmented` for short pill toggles (duration picker, import mode, scope) — never buttons with no radio semantics. `swatch` for pick-one-of-N pictures/colours with no text to show (via `SwatchRadios`). A filter with an "All" option maps a sentinel value to `null` (§4.11) | `label`, `hideLabel`, `options: {value,label,description?,disabled?,swatch?}[]`, `value`, `onChange(value)`, `appearance` `'list'` (default) / `'segmented'` / `'swatch'`, `optionClassName` (swatch cell size), `name`, `disabled`, `className`, `invalid`, `error` (inline `role="alert"`), `aria-describedby` — merged with a surrounding `Field`; `aria-invalid` sits on the radiogroup; ref → the `<fieldset>` |
| `slider.tsx` → `Slider` (ROK-1646) | Labelled native range, `appearance-none` so the thumb sizing applies: label left, a 44px (`h-11`) hit area over a 6px `bg-edge` track filled in `success` to the value, a 20px `bg-success` thumb, `font-mono` `<output aria-live="off">` readout right. Replaces the duplicated `SLIDER_CLS`. | Any bounded numeric filter/threshold — and every sibling in that filter family (§4.11 DON'T) | `label`, `hideLabel`, `value: number`, `onChange(number)`, `min`/`max`/`step`, `formatValue` (readout + `aria-valuetext`), `showValue` (default true), `wrapperClassName`, ref → the input. Renders its own label — don't wrap it in `Field` |
| `search-input.tsx` → `SearchInput` (ROK-1646) | `Input` with `type="search"` (role `searchbox`), a decorative leading magnifier, and — while there is text — a 44px `Button ghost iconOnly` named "Clear search" (the `sm` Button on `fieldSize="sm"`, so it fits the 36px frame from `lg`) that empties the box, refocuses it and fires `onSearch('')` at once. The browser's own cancel glyph is hidden. | Every search/filter text box — list pages, picker modals, toolbars. Replaces `ModalSearchInput` (migration: ROK-1647) | `value`, `onChange(string)`, `label` (→ `aria-label`; omit inside `Field`), `onSearch` (debounced, never on mount), `debounceMs` (default 300), `onClear`, plus `Input` props (`fieldSize`, `invalid`, …), forwarded ref |
| `combobox.tsx` → `Combobox` (+ `use-combobox.ts`, `use-anchored-popup.ts`, `combobox-popup.tsx`) (ROK-1646) | **The** autocomplete, in-house WAI-ARIA 1.2: an `Input` (ref forwarded) with `role="combobox"` / `aria-expanded` / `aria-controls` (only while open) / `aria-activedescendant` (focus never leaves it) and a `role="listbox"` at `Z_INDEX.MODAL + 1`, portalled into the surrounding `[role="dialog"]` (so `aria-modal` doesn't hide it) or else `<body>`. Keys are ignored during IME composition; an external reset of `value` to `null` clears the text; one persistent `role="status"` region announces loading / empty / error. Keys: ↑/↓ open then move (wrapping), Home/End jump, Enter picks, Esc closes (a second Esc clears text + value), Tab commits the active option. Closes on an outside press; keeps the active row in view. `useAnchoredPopup` (shared by the listbox, `NotifyBell`, the hub Manage menu, Valheim's `ItemDetail` and the WoW Forever talent tooltip, ROK-2150) opens the `fixed` popup below its anchor, flips it above when its rendered height does not fit below, and clamps it into the viewport when neither side fits (ROK-2030) — a `fixed` popup cannot be scrolled into view. | Type-to-pick from a long or async list (game search, realm). A short fixed list is a `Select`. Free-text adopter: the realm picker (`plugins/wow/components/realm-autocomplete.tsx`, ROK-1654) passes `inputValue` + `onInputChange` so a typed realm that isn't in the list still reaches the parent, and `value` = the option whose name matches the text exactly (else `null`). | `options`, `getKey`, `getLabel`, `value`, `onChange(option \| null)`, `label` (or `Field`, which also names the listbox), `inputValue` + `onInputChange` (controlled text; omit to let it own the text), `renderOption(option, { active, selected })`, `loading` + `loadingText`, `emptyText` (default "No results"), `errorText`, `placeholder`, `disabled`, `invalid`, `fieldSize`, `portalContainer` (overrides the portal target), `className`, `trailing` (interactive slot at the input's right edge, e.g. a 44px clear `Button ghost iconOnly`), `openOnFocus` (open on focus with nothing highlighted, to offer suggestions before typing), `testIds` (`{ input, popup, option }` → `data-testid` on the input, the popup and every `role="option"` row) |
| `file-picker.tsx` → `FilePicker` (ROK-1655) | A `Button` (default `secondary`) that opens a hidden native `<input type="file" tabIndex={-1}>`. The input's value resets after every pick, so the same file fires twice; `loading` / `disabled` disable both. | Every file upload (avatar, logo, import, feedback screenshot — ROK-1313). Plan ruling 1: a primitive, not a guard exemption for a raw `<input type="file">` | `children` (the trigger's name), `onFiles(File[])` (never empty), `accept`, `multiple`, `loading` + `loadingLabel`, `disabled`, `variant`, `size`, `fullWidth`, `className`, `inputProps` (e.g. `data-testid`), ref → the native input (a drop zone calls `ref.current.click()`) |
| `color-input.tsx` → `ColorInput` (ROK-1655) | A native `<input type="color">` well (44px, `rounded-lg border-edge`, the shared focus ring) named "<label> colour picker", beside a `mono` hex `Input`. The hex field keeps a draft: only a complete `#rrggbb` is reported (lowercased); anything else is `aria-invalid` and reverts on blur. Controlled only. | Any user-chosen colour — the value is caller data, never a theme colour. **No production caller since TDB:991** removed the community accent (BrandingSection was the only one); kept as the inventory primitive (demoed in `/dev/design-system` Forms) for the next user-chosen colour rather than re-invented | `value` (`#rrggbb`), `onChange(hex)`, `label`, `disabled`, `invalid`. Inside a `Field` the hex field takes the Field's id / label / hint / error |
| `form-classes.ts` → `FIELD_FRAME`, `FIELD_FRAME_BASE`, `FIELD_PAD`, `FOCUS_RING`, `FOCUS_WITHIN_RING`, `DISABLED` (ROK-1646; `FOCUS_WITHIN_RING` ROK-1868) | The class strings the form primitives share. `FOCUS_WITHIN_RING` (`focus-within:ring-2 focus-within:ring-success/80`) is the §4.11 ring for a frame whose focusable child is a `contenteditable` | Building the next form primitive (`Select`, `Textarea`, `SearchInput`…) — never re-type the frame | — |
| `bottom-sheet.tsx` → `BottomSheet` | Mobile drawer from the bottom, drag-to-dismiss. Lays out against the VISIBLE viewport: height, cap and bottom edge come from `window.visualViewport` in px via `useVisibleViewport` (`bottom-sheet-viewport.ts`, exposed as `--sheet-vh`), so iPad/iOS Safari toolbars never hide the footer (ROK-1640/1641). Body scroll lock is ref-counted with `Modal` (`hooks/use-body-scroll-lock.ts`), so a confirm stacked over an open sheet can close without unlocking the page. While open, Tab / Shift+Tab wrap inside it (`useTabTrap`); focus moves in on open and back to the opener on close, unless another dialog already took it (ROK-1650). While closed it stays mounted (it slides off-screen) but its overlay layer is `inert` + `aria-hidden="true"`, so nothing in a closed sheet is a Tab stop or in the accessibility tree (ROK-1875) — tests that query sheet contents by role open it first | Mobile equivalent of a modal or panel | `isOpen`, `onClose`, `title`, `maxHeight` (default `60vh`, resolved against the visible viewport), `initiallyExpanded`, `ariaLabel`, `footer` (ROK-1655 — a pinned `shrink-0` bar after the scrolling body, `data-testid="bottom-sheet-footer"`), `closeGuard` + `discardMessage` (§4.4) + `discardCopy` (ROK-2264 — the confirm's title and button labels, same `DiscardCopy` as `Modal`; a Modal-at-≥1024px / sheet-below overlay passes it to BOTH branches), `closeDisabled` (ROK-2068 — a destructive request is in flight: Escape, the backdrop and swipe-down do nothing and the header × is `disabled`, so the request's outcome is always shown; pass the mutation's `isPending`), `stacked` (ROK-1738 — a sheet opened from inside an open `Modal`: lifts it from `Z_INDEX.BOTTOM_SHEET` (45, under the Modal's 50) to its own `Z_INDEX.MODAL_STACKED` (55), strictly above every Modal, so it paints above its host whatever order the portals mounted in; its discard confirm sits at `MODAL_STACKED + 1`, toasts (60) stay above both; demo: "BottomSheet — stacked over a Modal" on `/dev/design-system`; the onboarding wizard is a z-50 dialog too, so its Calendar step provides `CalendarSheetsStacked` (`features/calendar-sync/calendar-sheet-stack.ts`) and the calendar sheets opened from it pass `stacked`, ROK-2022) |
| `modal.tsx` → `Modal` (+ `modal-frame.tsx` → `ModalFrame`, the unguarded shell) | Portalled dialog, focus trap + ARIA (ROK-342). A `flex flex-col max-h-[90dvh]` column: `shrink-0` header, a `flex-1 min-h-0` body that scrolls, and an optional pinned `footer` bar (`data-testid="modal-footer"`) that never scrolls away (ROK-1655, §4.4). Feature code imports `Modal`; only `DiscardChangesConfirm` renders `ModalFrame` Optional `returnFocusRef` (where focus goes when the opener is gone, ROK-2344), `role` (`dialog` default; `ConfirmDialog` passes `alertdialog`) and `ariaDescribedBy`. | Desktop dialogs, confirmations | `isOpen`, `onClose`, `title`, `maxWidth` (default `max-w-md`), `bodyClassName` (replaces only the body skin, §4.4), `footer`, `closeGuard` (from `useDirtyCloseGuard`) + `discardMessage` + `discardCopy` (§4.4), `initialFocusRef`, `zIndex` (frame only; default `Z_INDEX.MODAL`), `closeDisabled` (ROK-2068 — while a destructive request is in flight, Escape and the backdrop do nothing and × is `disabled`; pass the mutation's `isPending`). Escape closes only the TOP open overlay: `ModalFrame` and `BottomSheet` share one listener (`hooks/use-escape-layer.ts`, ROK-1738) that hands the key to the most recently opened one, so a dialog stacked over another never closes both, and a lone one closes wherever focus is. The × keeps `aria-label="Close modal"` and carries `FOCUS_RING` (the shared `success/80` keyboard ring from `form-classes.ts`) |
| `story-viewer.tsx` → `StoryViewer`, `KenBurnsBackground` (+ `story-viewer.parts.tsx`, `use-story-navigation.ts`, `use-story-autoplay.ts`, `use-hold-to-pause.ts`, `story-controls.ts` → `useStoryControls`, `hooks/use-prefers-reduced-motion.ts`, `hooks/use-document-hidden.ts`) (ROK-2187) | **The** full-screen paged story (§4.34): a portalled `aria-modal` dialog with focus trap, ref-counted scroll lock and an Escape layer; segmented progress, tap left half = back / right half = next, swipe, ←/→, Esc and × close; never wraps, never auto-advances. Phone = full viewport; ≥1024px (`DESKTOP_MQ`) = centred 9:16 card + round side arrows. `KenBurnsBackground` = a slowly panning screenshot (static under reduced motion or `still` — Save-Data / slow link; token gradient without `src`) | A story/recap sequence the player pages through (GG <year>). Not for content a user edits or picks from — that is `Modal` / `BottomSheet` | `title`, `slides` (`{ id, label, content: node \| () => node, background? }`), `onClose`, `initialIndex`, `onIndexChange`, `headerExtra` |
| `discard-changes-confirm.tsx` → `DiscardChangesConfirm` (ROK-1640, shared by ROK-1655) | "Discard your changes?": a `ModalFrame` (so it stacks above a sheet and is never itself guarded) with `secondary` "Keep editing" (focused on open) and `destructive` "Discard" (`data-testid` `discard-changes-keep` / `discard-changes-discard`) | Rendered for you by `Modal` / `BottomSheet` when they get a `closeGuard`. Render it yourself only for a custom overlay | `isOpen`, `onKeep`, `onDiscard`, `message` (default "Your changes haven't been saved yet."), `copy` (`DiscardCopy` — `title` / `keepLabel` / `discardLabel`, each defaulting to the edit wording; for a close that loses something other than an edit, e.g. the one-time admin password after Reset: "Leave without copying the password?" / Stay / Leave, TDB:1928), `zIndex` (a `stacked` sheet passes `Z_INDEX.MODAL_STACKED + 1`) |
| `confirm-dialog.tsx` → `ConfirmDialog` + `use-confirm.tsx` → `useConfirm()` (ROK-2344) | The themed replacement for the browser's `confirm()` (unthemed, blocking, and a silent no-op in embedded panes/webviews/PWAs). The shared `Modal` (focus trap, Escape layer, focus returned to the opener) as `role="alertdialog"` with `aria-describedby` on the message (other modals stay `dialog`), with a `secondary` Cancel (focused on open, so Enter never confirms by accident) and a `primary` — or, with `destructive`, `destructive` — confirm (`data-testid` `confirm-dialog` / `confirm-dialog-cancel` / `confirm-dialog-confirm`). Stays a centred dialog on a phone, like `DiscardChangesConfirm`: a two-button question is not a panel, so §4.4's sheet split does not apply. The message keeps newlines (`whitespace-pre-line`) | Every yes/no question before an action — delete, clear, ban, cancel/publish/restart. **Never call `confirm()` / `window.confirm()`** — ESLint's scope-aware `no-restricted-globals` / `no-restricted-properties` fail lint, `confirm-dialog.guard.test.ts` is the backup. A confirm with its own form or extra content (a reason field, a summary) is still a purpose-built `Modal` | `const { confirm, confirmDialog } = useConfirm()`; render `{confirmDialog}` once and `if (!(await confirm({ title, message, confirmLabel?, cancelLabel?, destructive?, returnFocusRef? }))) return;` — pass `returnFocusRef` when the opener can unmount as the dialog opens (a phone panel that closes itself): focus goes there on close instead of `<body>` (`useFocusTrap`'s fallback, also on `Modal`). Resolves `false` on Cancel, ×, Escape, the backdrop, a second `confirm()` and unmount. `ConfirmDialog` itself takes the same options + `isOpen`, `onConfirm`, `onCancel` |
| `show-once-secret-dialog.tsx` → `ShowOnceSecretDialog` (ROK-2263, extracted from the ROK-1833 Valheim mod-token dialog) | The show-once secret dialog: `Modal` (`max-w-lg`) at ≥1024px, `BottomSheet` below (§4.4); a §4.7 `warning` `role="status"` explainer banner, the secret in a read-only `PasswordInput` (masked until "Show token") inside a `Field`, a `Button secondary sm` copy action that reads "Copied" once copied (stays — unlike `CopyButton`'s 2s flash, so the operator can see the guard is disarmed), and a `secondary` "Done" footer. Until the secret is copied every close path (×, Escape, backdrop, swipe, Done) asks "Leave without copying the token?" / Stay / Leave (`useDirtyCloseGuard` + `DiscardChangesConfirm`, the backup reset idiom). The secret lives only in the caller's state; the caller mounts the dialog only while open, so closing drops it | Any secret the server returns exactly once — mod-link tokens (Valheim), backup-export (clone access) tokens. Never hand-roll a `PasswordInput` + copy + guard again | `title`, `secret`, `onClose`, `explainer` (default "This token is shown once. Copy it now — Raid Ledger keeps only a fingerprint."), `secretLabel` (default "Token"; lowercased it names the reveal toggle), `copyLabel` (default "Copy token"), `discardMessage` (default "This token won't be shown again."), `discardCopy` (Modal only; default the Leave/Stay copy), `leading` (content above the secret, e.g. a read-only id + `CopyButton`), `children` (content below the copy button; a function receives `markCopied` for a second copy path such as a config block), `testIdPrefix` (default `show-once-secret` → `-dialog` / `-value` / `-copy`) |
| `dialog-banner.tsx` → `DialogBanner` (ROK-2136) | The §4.7 inline banner: a `/10` token tint with `/30` border — `warning` for a 409 (copy + a `warning-soft` `sm` "Load their version" action), `danger` for a failed save. `role="alert"` by default; a persistent notice already present on load passes `role="status"` so it is not announced as an interruption (ROK-2137) | Editor dialogs with optimistic concurrency (hub session note, Forever "Guild message") above their fields; and a persistent in-card decision notice — the Forever card's editor-only "Changed in game" (`role="status"`, `spacing=""`, ROK-2137) | `tone` (`warning` \| `danger`), `testId`, `role` (`alert` default \| `status`), `spacing` (default `mb-4`; `''` inside a card's own gap), `children` |
| `modal-helpers.tsx` → `ModalSearchInput`, `ModalEmptyState`, `ModalListBody` | Search + empty + list body inside a modal. `ModalSearchInput` is now a thin wrapper that delegates to `SearchInput` (ROK-1647) and still requires a `label` (→ `aria-label`) | Any searchable picker modal. New code uses `SearchInput` directly | see file |
| `fab.tsx` → `FAB` | Floating action button | One primary create action per mobile page — a neutral-toned Filters FAB (§4.1, ROK-1659) may stack directly above it, same right edge, 12px gap; the create FAB keeps the emerald fill | `onClick`, `icon` (default `PlusIcon`), `label` |
| `filter-chip.tsx` → `FilterChip` + `filter-chip-classes.ts` → `filterChipClass`, `FILTER_CHIP_BASE` / `_ON` / `_OFF`, and the ON parts `FILTER_CHIP_ON_FILL` / `_EDGE` / `_LABEL` for a pressed toggle with its own geometry (ROK-1943, ROK-2172) | The §4.3 toggle chip: `<button type="button" aria-pressed>` with the fixed 44px pill geometry, OFF `bg-panel border-edge text-secondary`, ON amber tint with a `text-amber-400` label (readable in the light family, §6.9), optional leading icon `aria-hidden`. Promoted from the gallery's copied class strings by its first product adopter, the Valheim Map pin filter. | Toggling one filter value on/off inside a filter body (pin types). Not navigation (`NavChip`), not a page's whole filter set (§4.1), not a read-only state (`StatusChip`) | `label`, `pressed`, `onPressedChange(next)`, `icon`, `disabled`, `className`, `testId`, `controls` (the filtered region's id → `aria-controls`; ROK-1927 Attunements detail tabs) |
| `removable-chip.tsx` → `RemovableChip`, `REMOVABLE_CHIP_CLASS` (ROK-2027) | The §4.3 removable selection chip: a non-focusable `<span>` pill (`inline-flex items-center gap-2 pl-3 min-h-[44px] rounded-full bg-success/10 border border-success/30 text-sm font-medium text-success`, no `aria-pressed`) whose only control is a flush-right 44px `Button variant="ghost" iconOnly` named `removeLabel` (`XMarkIcon` `aria-hidden`); optional `detail` as `text-xs text-muted`. Promoted from the WoW event form's `SelectedChips` (ROK-1654) by its second adopter, the hub Gallery's scoped-subject chip. Tokens only — flips with `success` across families. | Showing something already picked that can be removed (selected dungeons/raids, a gallery scoped to one player). Not a toggle (`FilterChip`), not navigation (`NavChip`), not a read-only state (`StatusChip`) | `label`, `removeLabel`, `onRemove`, `detail`, `testId` |
| `nav-chip.tsx` → `NavChip`, `NAV_CHIP_CLASS` | Navigational link chip | Linking to a sibling lineup/page from a banner | `to`, `children`, `testId` |
| `tab-row.tsx` → `TabRow` (+ `tab-row.helpers.ts` → `useHashTab`, `tabFromHash`, `tabPanelId`) (ROK-1785) | Underline tab **links** promoted from the ROK-1781 guild-page prototype: a `<nav aria-label>` of plain `<a href="#id">`, the active one `aria-current="page"` with the `border-success` underline (OFF `text-muted`, `hover:border-edge-strong`), 44px tall, `FOCUS_RING` inset so the scroller never clips it. `useHashTab(ids, defaultId)` → `[activeId, selectTab]` reads `location.hash` and follows `hashchange` / `popstate`; no hash, an unknown one or a hidden tab's id resolves to `defaultId`. Phone: the row never wraps — it scrolls sideways inside its own `<nav>` (thin scrollbar, `overscroll-x-contain`), never the page; an active tab the row clips (a deep link to the last tab) gets `scrollIntoView({ inline: 'nearest', block: 'nearest' })` on mount and on change, an unclipped one is left alone so the page never jumps to the row. **Panel ids are `tabPanelId(prefix, id)` → `<prefix>-tab-<id>`, never the bare id** — a bare id makes the browser jump to the panel on load and on every click. In-page jump links ("See members") are plain `<a href="#members">` or call `selectTab`; a react-router `<Link to="#members">` pushes state without a `hashchange`, so the hook misses it. **More menu (ROK-1876, ruling 2026-10-21 option A), any width:** when the tabs don't fit the row's *measured* width (`useTabRowFit` in `tab-row-fit.ts` reads an invisible `TabRowMeasure` layer whose labels are CSS `content`, so no duplicate text nodes; it measures in a layout effect so the first frame is already split, derives the split during render, and re-measures when the row or the measure layer resizes (a web-font swap, a label change) and on `document.fonts.ready` — never a fixed count), the first tabs that fit stay and the rest go behind a **"More ▾"** trigger at the row's end (`tab-row-more.tsx` → `TabRowMore`). When the **active** tab is one of the hidden ones the trigger shows **its name** ("Planner ▾") with the `TAB_ON` underline and `aria-label="Planner, more sections"` (the name starts with the visible label); the visible row never reorders. The menu is §4.14 (`menu-keys.ts`: first item focused, arrows wrap, Home/End, Esc/Tab/outside `pointerdown` close, so does an outside hash change; any pick returns focus to the trigger); items stay plain `<a href="#id" role="menuitem">`, the active one `aria-current="page"` + a `success` check. The scroller is now the tab `<ul>` (`data-testid="tab-row-scroller"`), not the `<nav>`, so the menu isn't clipped; sideways scroll stays only as the fallback. Smoke ids: `tab-row-more-trigger` (`data-active="true"` when it names the active tab), `tab-row-more-menu`, `tab-row-more-item-<id>`. Demo: the two 320px rows under "TabRow — hash-synced tab links" on `/dev/design-system`. New pattern: TabRow — hash-synced underline tab links; nothing in §3.1 deep-links or scrolls without wrapping. New pattern: TabRow More menu — overflow tabs into a §4.14 menu that adopts the hidden active tab's name; `HubsNavItem`'s menu is a nav list, not an overflow of a measured row. | Deep-linkable page **sections** — each tab is a URL (`/guilds/7#members`) a user can share or return to (the guild page). **Not** for a choice or a filter value — that is the segmented `RadioGroup` (§4.11); not for switching content inside a card, modal or sheet, where a URL hash means nothing. | `tabs` (`{ id, label, hidden? }[]`, hidden ones not rendered — leave their ids out of `useHashTab` too), `activeId`, `label` (the nav's name), `className` |
| `switch.tsx` → `Switch` | Accessible on/off switch: native `<button role="switch" aria-checked>`, Space/Enter toggle, `focus-visible` ring, disabled dims + blocks, `bg-success` on / `bg-dim` off (ROK-1612). The track is 24px tall but a transparent `::before` (`before:-inset-y-2.5`) makes the hit area 44px | Any boolean setting that applies immediately (admin toggles, feature opt-ins). Not for form fields submitted later — use a checkbox | `checked`, `onChange(next)`, `label` (accessible name), `aria-describedby` (link a visible helper line), `disabled`, `className`, `testId` |
| `new-badge.tsx` → `NewBadge` | "New" marker | Freshly added items | `visible` |
| `plugin-badge.tsx` → `PluginBadge` | Image-only plugin attribution badge | Marking plugin-contributed UI | `icon`, `iconSmall`, `label`, `size` |
| `role-badge.tsx` → `RoleBadge` | Admin (amber) / Operator (emerald); member renders nothing | Showing a user's role | `role`, `className` |
| `status-chip.tsx` → `StatusChip`, `StatusChipTone` (ROK-1776) | The read-only §4.21 status chip: `rounded-full border text-xs font-mono` with the token tone map (success / warning / danger on their `/10` fill + `/30` border, neutral `bg-panel border-edge text-muted`), `data-tone` on the span. Extracted from the Pelican admin state chip so admin and member surfaces share one copy of the classes. Not interactive. | Showing a live or checked state — the Pelican servers table, the event page's `GameServerStatusChip`. Also a neutral CATEGORY label (not a state) for the channel-binding purpose chips in `components/admin/ChannelBindingRow.tsx` (`tone="neutral"`, the contract's `BINDING_PURPOSE_LABELS`; ROK-2430). A tappable chip is §4.20; a filter toggle §4.3 | `tone`, `title` (required — colour is never the only signal), `children`, `className`, `size` (`sm` default `px-2 py-0.5 text-xs`; `md` `px-2.5 py-1 text-sm` for touch-sized rows — the phone "Your hubs" sheet), `wrap` (opt-in `whitespace-normal` for a long label that must wrap on a phone — the guild editor's "Inactive — linked to … after the grant" chip; default one line, `whitespace-nowrap`, which a plain `className` cannot override) |
| `menu-keys.ts` → `onMenuKeyDown`, `useFocusFirstItem`, `menuItems` (ROK-1618; moved from `lineups/cycle-4/scheduling-menu-keys.ts` in ROK-1875) | The §4.14 dropdown keyboard model for any `role="menu"` popover: the first enabled `[role="menuitem"]` takes focus on open, ArrowDown/ArrowUp wrap, Home/End jump. Esc / Tab / outside-press closing stays with the caller (it owns the open state and the trigger to return focus to). | Every `role="menu"` popover — `SchedulingManageDropdown`, `SchedulingTimeMenu`, the calendar-sync menus, the community member menu, the header Hubs menu. Do not copy the traversal | `onMenuKeyDown(e)` on the menu's `onKeyDown`; `useFocusFirstItem(menuRef, open)` |
| `action-menu.tsx` → `ActionMenuList`, `ActionMenuItem` (+ `use-menu-dismiss.ts` → `useMenuDismiss`) (ROK-2140, extracted from `UserManagementRow.tsx`) | The §4.11 row action menu: `role="menu"` of `<Button role="menuitem" variant="ghost" size="sm" fullWidth>` rows (`destructive-soft` for a destructive item, no per-item hue), label span widened so icon + text pack left. `placement="popover"` floats it under a `relative` trigger wrapper (`bg-panel border-edge rounded-lg shadow-lg p-1`); `placement="inline"` lays the same rows out in place — the body of a phone "More" `BottomSheet`. Esc / outside-click dismissal comes from `useMenuDismiss`; it has no arrow-key traversal (that is §4.14 `menu-keys.ts`). Demo: "ActionMenuList — placement inline" on `/dev/design-system`. | A ⋯ row/overflow menu of 2–5 actions (admin user rows, the character header's admin actions) — desktop popover, phone sheet body | `items` (`{ key, icon, label, destructive?, onClick }[]`), `placement`, `label` |
| `overflow-action-menu.tsx` → `OverflowActionMenu` (ROK-2344, lifted from `ForumActionMenu`) | The whole ⋯ trigger + menu: `ActionMenuList` popover at ≥1024px (`DESKTOP_MQ`; outside press via `useMenuDismiss`, Escape via a `useEscapeLayer` layer, so inside a Modal one Escape closes only the menu and focus goes back to the trigger) and the same rows `placement="inline"` in a `BottomSheet` titled by the label below. Choosing a row closes the menu first; no items → renders nothing. | Any row/topbar ⋯ menu that is not the character header's tile layout — forum posts, PUG cards, the event page's phone "More actions". Never a `fixed inset-0` click-catcher + absolute panel. A shared-component extraction, not a new pattern: it only composes `Button` + `ActionMenuList` + `BottomSheet` + `useMenuDismiss`, so the trigger/viewport split lives in one place. Future adopter: `plugins/wow/slots/character-admin-overflow.tsx` (still hand-wires the same parts) | `label` (trigger name, menu name, sheet title), `items`, `testId`, `variant` (`ghost` default / `secondary`), `icon` (default horizontal ellipsis), `isolateClicks` (stop clicks — portalled sheet clicks included — reaching a clickable parent row) |
| `loading-spinner.tsx` → `LoadingSpinner` | Full-page spinner | `Suspense` fallback for lazy routes | — |
| `infinite-scroll-sentinel.tsx` → `InfiniteScrollSentinel` | IntersectionObserver "load more" sentinel | Paginated grids | see file |
| `pull-to-refresh.tsx` → `PullToRefresh` | Mobile pull-to-refresh wrapper | Mobile list pages | `onRefresh`, `children` |
| `scroll-collapsible.tsx` → `ScrollCollapsible` | Titled collapsible section | Long secondary content | `title`, `defaultOpen`, `children`, `className` |
| `markdown-text.tsx` → `MarkdownText` | Safe inline markdown, one `<p>` per line (bold/italic/code/link/breaks; `text-sm text-muted`); raw HTML NOT rendered. Runs on the shared `MarkdownInline` tokenizer with strike + autolinks off; link safety = the contract's `isSafeMarkdownHref` (ROK-1868) | Short user-authored inline text (a banner reason) | `text`, `className` |
| `markdown-block.tsx` → `MarkdownBlock` (ROK-1868) | Block markdown for the hub-post subset: paragraphs (blank line), `<br>` (single newline), flat bullet / numbered lists (`<ol start>`; indented markers flatten), `#`/`##`/`###` headings (ROK-1898 — rendered `h3`/`h4`/`h5` via `MD_HEADING_TAG`, never a page-level `h1`; sizes `MD_CLASSES.h1–h3`), and the inline set — bold, italic, ~~strike~~, `code`, `[label](href)` + `<https://…>` autolinks (nestable). `####`+, quotes, images, tables and raw HTML render as literal text; unsafe hrefs stay text. React elements only, never `dangerouslySetInnerHTML`. Classes from `markdown/markdown-classes.ts` → `MD_CLASSES` (shared with the editor, D22); the root sets no text size | Multi-paragraph user-authored formatted text (hub posts) — not `MarkdownText` | `text`, `className?` (size, height clamp), `testId?` |
| `markdown-inline.tsx` → `MarkdownInline` (ROK-1868) | One line of inline markdown as a fragment — the tokenizer under `MarkdownText` and `MarkdownBlock` (`markdown/markdown-inline-parse.ts`, a regex-free forward scanner, `\` escapes) | Only when building another markdown surface — wrap it in your own `<p>`/`<li>` | `text`, `strike?` (default `true`), `autolink?` (default `true`) |
| `markdown/lazy-markdown-editor.tsx` → `LazyMarkdownEditor` (ROK-1868) | **The only import path** for the WYSIWYG Markdown editor: `lazy(() => import('./markdown-editor'))` + a frame-shaped `aria-busy` loading `div` ("Loading editor", sr-only) + an error boundary that falls back to `Textarea showCount` with the same `value`/`onChange` (a failed chunk never blocks posting). `lazy-markdown-editor.guard.test.ts` fails any file outside `ui/markdown/**` importing `@tiptap/*` or `markdown-editor` statically | Composing multi-paragraph formatted text that `MarkdownBlock` renders (hub posts) — §4.26 | same props as `MarkdownEditor` |
| `markdown/markdown-editor.tsx` → `MarkdownEditor` (ROK-1868, default export = the lazy chunk `markdown-editor-<hash>.js`, ~139 KB gz) | TipTap 3 editor restricted to the hub-post subset (paragraph, hard break, bold, italic, strike, code, link, flat bullet/numbered lists); emits markdown via `getMarkdown()` + `normalizeEditorMarkdown`. Frame `div[data-md-editor]` = `FIELD_FRAME_BASE` + `FOCUS_WITHIN_RING`; the `contenteditable` is `role="textbox" aria-multiline`, `outline-none`, `text-base lg:text-sm`; classes from `MD_CLASSES`. Counter = `CharCounter` on the markdown SOURCE length | Never import directly — use `LazyMarkdownEditor` | `value` (markdown), `onChange(md)`, `maxLength`, `id?` / `aria-labelledby?` / `aria-describedby?` (wired by `Field`), `invalid?`, `disabled?`, `placeholder?`, `autoFocus?`, `testId?` |
| `markdown/markdown-toolbar.tsx` + `markdown/markdown-link-row.tsx` (ROK-1868, internal to the editor) | The formatting toolbar (`role="toolbar" aria-label="Formatting"`, one Tab stop, ←/→/Home/End roving tabindex; `Button variant="ghost" size="sm" iconOnly` with `aria-pressed`, `aria-keyshortcuts`, platform `title`; active `bg-overlay text-foreground`, idle `text-muted`; one `flex-nowrap overflow-x-auto` row below `lg`) and the inline link row under it (`Field` "Link address" + `Input type="url"` in a `noValidate` form, Apply, Remove link; bare host → `https://`, unsafe href → the contract's field error; Esc returns focus) | Not reusable on their own — part of `MarkdownEditor` | — |
| `chart-chrome.ts` → chart tooltip / axis chrome (ROK-1937) | The recharts chrome every chart shares, on CSS vars only: `chartBarTooltipProps` / `chartLineTooltipProps` (spread onto `<Tooltip>` — `contentStyle` `var(--color-panel)` fill + `var(--color-edge)` border + 8px radius, `labelStyle` and `itemStyle` in `var(--color-foreground)`, and a bar `--color-overlay` band / line `--color-edge-strong` rule `cursor`), `chartAxisProps` (`<XAxis>`/`<YAxis>`: `--color-muted` line + ticks), `chartGridProps` (`<CartesianGrid>`: dashed `--color-edge`), `chartPolarGridProps` + `chartPolarTick` (radar). The pieces are exported singly too (`chartTooltipContentStyle`, `chartTooltipLabelStyle`, `chartTooltipItemStyle`, `chartBarCursor`, `chartLineCursor`). `itemStyle` is load-bearing: recharts 3 paints a value line `entry.color \|\| '#000'`, and a `<Bar>` coloured through `<Cell>`s has no `entry.color`, so without it the value renders black. No `/dev/design-system` demo — the charts render on `/insights` and the event metrics page. | Every recharts chart — Community Insights, analytics. Series colours stay with the chart — raw hues for categorical series, semantic tokens for outcome series (attended / late / no-show, §2.2, ROK-1938) | spread the props; pass `fontSize` / `tickFormatter` / `horizontal` alongside |
| `CopyButton.tsx` → `CopyButton` | Icon copy-to-clipboard with checkmark + error toast; with `label`, icon + visible text that reads "Copied" for 2s, rendered as `Button variant="ghost" size="sm"` (44px tap target below `lg`, the shared focus ring) — the icon-only branch is unchanged (ROK-2136) | Copying invite codes, URLs; a labelled action such as "Copy for in-game" (Forever "Guild message" card) | `text`, `className`, `onCopied`, `label` |
| `ConnectivityBanner.tsx` | Offline/reconnecting banner | Mounted app-level | — |
| `DiscordJoinBanner.tsx` | Dismissible "join the Discord" banner (ROK-425) | Mounted app-level | — |
| `StartupGate.tsx` | Blocks render until system status resolves | App shell | `children` |
| `ThemeParticles.tsx` | Ambient canvas particles (§2.7) | App shell | — |

### 3.2 De-facto shared components (outside `ui/`)

| Component | Path | Use when |
|---|---|---|
| `game-card-parts.tsx` (`CoverImage`, `CoverPlaceholder`, `RatingBadge`, `GradientOverlay`, `CardTitle`, `GenreBadge`, `HeartButton`) | `components/games/` | Building ANY game tile. Do not hand-roll a cover + title + badge stack. |
| `game-badges.tsx` / `game-badges.helpers.ts` | `components/games/` | Badge row on a game card (sale %, owners, players, early access). `YouOwnBadge` takes an optional `playtimeMinutes` ("You own · 12h played", ROK-1375) — fed by `GameBadgeData.currentUserPlaytimeMinutes`, which only lineup nominations populate today |
| `GameRef.tsx`, `GameResearchDrawer.tsx`, `DrawerCard.tsx` | `components/games/` | Inline game reference that opens the research drawer (Cycle 4 U2) |
| `PriceBadge.tsx`, `GameCarousel.tsx`, `ScreenshotGallery.tsx` | `components/games/` | Price pill, tile rail, screenshot lightbox |
| `LiveBadge.tsx` | `components/events/` | The pulsing "LIVE" pill. No props: a static status span named "Live event" (live ad-hoc events). `href` + `label`: an external link to a live stream (§4.3 "LiveBadge as an external link", ROK-2410) |
| `hub-invite-cards.tsx` → `HubInviteShell` (ROK-1893; reused by ROK-2283) | `pages/hub-invite/` | The signed-out **link-landing card**: a page someone reaches from a one-time or shared link that shows one centred card (`max-w-md rounded-xl bg-surface border border-edge p-6`, `min-h-[60vh]` centring, `px-4` phone gutter) with a title, one line of copy and one full-width action. Adopters: `/h/:token` (hub invite) and `/signin-link` (the Discord `/login` tap-to-continue page, `pages/signin-link/signin-link-cards.tsx`). Reuse it for the next link landing instead of a fourth copy; `/p/poll/:token` still has a private `max-w-sm` twin (`ShareCardShell`). Tokens only, so it flips with every scheme. |
| `CommonGroundThemedRow.tsx`, `CommonGroundHero.tsx` | `components/lineups/cycle-4/` | Themed (Owned/Taste/Trending) rows, nomination hero |
| `HubMemberVirtualList` + `virtualSlice` (`hub-member-virtual.helpers.ts`) | `components/hub/` | A long, fixed-row-height list that must stay cheap at 2,000 rows — the §4.32 windowed member list. Reuse it; do not add a virtualisation library |
| `ArrangeRow` + `useRowDrag` + `arrange-draft.ts` (`moveRow`, `moveTo`, `toggleRow`, `moveAnnouncement`) | `components/hub/arrange/` (`moveRow` lives in `components/hub/move-row.ts`, re-exported) | Letting someone reorder / hide / add the cells of a configurable widget grid — the §4.28 arrange list. Reuse these; do not build a second sortable list or add a drag library |
| `SessionNoteItemsEditor` | `components/hub/session-note/` | An editable short list inside a form (ROK-1968 checklist): one `Input` per row, ghost `iconOnly` `Button`s for move up / move down / remove, and an "Add item" `Button` hidden at the cap. Not a new pattern — it composes inventory primitives and reorders with `components/hub/move-row.ts` `moveRow` (shared, so it does not pull the arrange chunk — §4.28 Chunks). Reuse it (or its shape) for the next keyboard-reorderable form list; use the §4.28 arrange list when the rows are a grid's cells |
| `NominatingComposite.tsx`, `VotingComposite.tsx`, `SchedulingComposite.tsx` | `components/lineups/cycle-4/` | Whole-phase page shells — extend these, don't build a fourth |
| `VoteToggleButton.tsx`, `StarToggleButton.tsx`, `VotesUsedPill.tsx`, `VotingRow.tsx` | `components/lineups/cycle-4/` | Vote/star affordances and the "N of M votes used" pill |
| `ConfirmationPill.tsx`, `UserLink.tsx`, `AnonymousDiscordName.tsx`, `ActivityTimeline.tsx` | `components/common/` | The confirmation pill, user mention, account-less Discord signup name + "via Discord" chip (not interactive itself — roster list rows wrap it in the ROK-381 guest-profile link from `lib/guest-profile-link.ts`, the same link slot cards build; never a member profile), activity feed |
| `NotFoundState` (`not-found-state.tsx`) | `components/common/` (ROK-2319) | **The one not-found state** — centred `py-12` notice: optional `h1` (`text-xl font-semibold text-foreground`), a `text-sm text-muted` sentence, optional router `Link` out drawn with `buttonClass({ variant: 'secondary' })`. Lifted from the hub's `NotFoundNotice` (which renders through it, unchanged on screen); the catch-all route's `NotFoundPage` (`pages/not-found-page.tsx`, `<Route path="*">` outside the AuthGuard) uses it with "Page not found" + "Go home". | Any "this thing doesn't exist" page. Per-entity not-found panels (`GameNotFound`, `LineupNotFound`, …) predate it — new ones use this |
| `QueryErrorState` (`query-error-state.tsx`) + `ErrorDetails` (`error-details.tsx`, text via `lib/error-text.ts`) | `components/common/` (ROK-2342) | **The one failed-query state** — same quiet centred `py-12` shape as `NotFoundState`, `role="alert"`: `h2` (`text-lg font-semibold text-foreground`) "Couldn't load <thing>", the `text-sm text-muted` sentence "Something went wrong on our end. Try again in a moment.", a `Button variant="secondary"` "Try again" wired to the query's `refetch`, and the raw `error.message` only inside `ErrorDetails` — a collapsed `<details>` "Technical details" (`text-xs text-dim`, message in a `bg-panel border-edge` mono block). Generalised from the Events page's old `EventsErrorState`. | Any list/page query's `isError`/`error` branch — check it BEFORE the empty state, so a 500 never reads as "No games found" / "No events this week". Only when there is no data (`error && !data`, or `items.length === 0` for an infinite list): a failed background refetch or later page keeps what is already shown; a failed next page swaps the scroll sentinel for a `py-6` "Couldn't load more …" retry wired to `fetchNextPage`. Props: `title`, `error`, `onRetry`, `message`, `testId`, `className` (outer spacing, default `py-12`). Never print `error.message` as the headline |
| `RouteErrorBoundary` + `RouteErrorFallback` (`route-error-boundary.tsx`) | `components/common/` (ROK-2342) | The route-level error boundary, mounted in `App.tsx` inside `Layout` around the routed `Suspense`: a page that throws while rendering keeps the header + nav and shows an in-shell fallback — `h1` "This page hit a problem", a muted sentence, `Back` (secondary; history back, else `/`) + `Reload` (primary), raw message in `ErrorDetails`; a stale-chunk error reads "New version available" instead. Resets when the path changes. The root `ErrorFallback` (app-entry.tsx) is now token-themed too and only shows when the shell itself crashes. | Already mounted once — don't add per-page boundaries for render crashes |
| `forumByline` (`forum-byline.ts`) + the hub `Pill` "via Discord" | `components/hub/forum/` (ROK-2208) | **New pattern: "via Discord" byline chip on hub Forum messages** — a neutral `Pill` (`title="Posted from Discord"`) after the author name on every Discord-origin thread row and message, guest or linked; a guest shows under their Discord name and avatar. A banned or deactivated author (`author.blocked`, ROK-2328) shows as "Blocked user" (ROK-2417) with the neutral initial disc (no avatar) on the byline, list row, latest-reply preview and discussion cards — the same treatment as "Former member". Token-only (the older `AnonymousDiscordName` chip uses raw indigo hues repainted in `index.css`; do not copy that). |
| `ForumSignupLine` (`forum-signup-line.tsx`), reached through `ForumReplyItemView` | `components/hub/forum/` (ROK-2274) | **New pattern: forum system line** — a muted single-line row in a forum reply list for a `kind: 'signup_line'` reply ("✅ Mirelle signed up as Healer" in an event's Raid Ledger thread) and, since ROK-2297, a `kind: 'copy_header'` reply ("Earlier chat from … · N messages, <range>" above chat copied between an event and its reschedule poll). `ActivityTimeline` is a standalone feed and `ForumMessage` carries avatar/byline/menu, so neither fits inline between replies. No card, no avatar, no byline: `text-sm text-muted` text (a signup line leads with its own emoji; the copy header has none), a `text-xs text-dim` `forumAgo` time, and the forum "⋯" menu with **Delete only**, shown when the server grants `can.delete` (officers), never Edit. It keeps the `forum-reply-<id>` anchor and the `ring-success` deep-link highlight. Not counted in `replyCount` (server). Tokens only. Sample: `/dev/design-system` → primitives → "Forum signup line — system row". | Any app-written line inside a forum thread. Branch on `reply.kind` in `ForumReplyItemView`; do not render a system line through `ForumMessage` |
| `Layout.tsx`, `Header.tsx`, `Footer.tsx`, `bottom-tab-bar.tsx`, `mobile-page-toolbar.tsx`, `more-drawer.tsx`, `live-region-provider.tsx` | `components/layout/` | App chrome. `live-region-provider` is the a11y announcer — use it, don't `alert()`. The shell's min-height is the VISIBLE viewport, with pinch-zoom and the on-screen keyboard kept out of it and re-read once a rotation settles (a `ResizeObserver` on a hidden fixed layout-viewport sentinel, plus timed reads at 150 and 500 ms; a turn made with the keyboard up floors on the last unfocused height at that width), and `min-h-dvh` as the first-paint fallback (`use-shell-height.ts`). Closing the keyboard on a page no taller than that floor scrolls back to where the field was focused. In DEMO_MODE, `?vpdebug=1` (remembered across tabs until `?vpdebug=0`) shows a live viewport readout just above the footer (`web/src/dev/ViewportReadout.tsx`) for checking a real device. iPad Safari still scrolls or pans any page past the document's end, and fills that area with the root canvas colour (html's `background-color` with body's blended over it; background images don't count). So the canvas (`html`) = `--color-surface`, `body` has no background, and the shell paints `--color-backdrop` — the run-out reads as footer; a chromeless `/p/*` page (no footer, ends on backdrop) keeps the canvas `--color-backdrop` via `html[data-chromeless]`, which `Layout` sets while it renders. Don't set a `body` background, and don't "fix" the band with a taller floor or a footer shadow. The chromeless `/p/*` shell's `<main>` is `flex flex-col`, so a public page fills it with `flex-1` rather than its own `min-h-dvh`; `body` / `#root` carry no `100vh` floor (ROK-1661) — don't add one back. |
| `hub-nav/bottom-hubs-button.tsx` → `BottomHubsButton` (+ lazy `bottom-hubs-sheet.tsx`) | `components/layout/` | **The raised centre bottom-nav action** (ROK-1875, operator ruling 2026-10-21) — the middle of the bottom bar's five even `grid-cols-5` slots (Calendar · Events · Hubs · Games · Players). A 56px `bg-success text-white` circle (`HubsCircle size="raised"`) (the label paints `--color-status-solid-label`, so it clears AA in both families) with a `border-4 border-surface` collar, raised 24px above the bar and absolutely centred in its column so it never widens it; the "Hubs" label sits at the bar's bottom like every tab. A hub member taps it for the "Your hubs" `BottomSheet` (the header menu's `GuildRows`, then ROK-2152's "Popular hubs" section — `PopularHubsSection size="lg"`, up to 5 hubs the viewer is not in, `border-t` when it follows their rows — then "Browse all hubs →"; a pick closes it); no hubs / loading / error → a plain link to `/hubs` (D1), except a viewer with no hubs whose `/guilds/mine` has settled and who has ≥1 popular hub to suggest gets the sheet with only that section (ROK-2152 Q1, `useHubsNavLists`). Active (`aria-current="page"`, a `ring-success/40` ring) via `isHubsNavActive`. The hidden bar slides `calc(100% + 2rem)` so the circle tucks away too. One per bar — never a second raised slot. |
| `AvatarWithFallback.tsx`, `RoleIcon.tsx`, `journey-hero/`, `submit-bar/` | `components/shared/` | Avatars, role glyphs, the journey hero and the sticky submit bar. `RoleIcon` reads the core tank/healer/dps table in `components/shared/role-icons.ts` (ROK-2359, moved out of the WoW plugin). Core character/roster cards never import a plugin's class icons or profession pills: they render the `character-card:class-icon` (context `{ characterClass, iconClassName }`) and `character-card:professions` (`{ professions, separator? }`) plugin slots, which the WoW plugin fills and which render nothing while it is inactive. Every Discord-user avatar goes through `AvatarWithFallback` (`avatarUrl` or `user`+`gameId`, `sizeClassName`, optional `loading`, `alt` — `""` when decorative): a dead URL falls back to neutral-token initials, reset per URL (ROK-1714); never a raw `<img>` from a Discord hash. **Signed Discord avatars (ROK-2420):** a member DTO carries `discordAvatarUrl` — a signed, API-relative proxy path (`/discord-avatars/...`) — and `discordLinked`; `toAvatarUser` prefers `discordAvatarUrl` over the legacy hash-to-CDN build, and every adapter that rebuilds an avatar object forwards both (`discordAvatarFields`, or `toAvatarGroupMember` for `MemberAvatarGroup`). Never prefix or build that URL by hand: `resolveApiImageUrl` (`lib/api-image-url.ts`) prefixes `API_BASE_URL` onto `/discord-avatars/` paths (absolute URLs pass through; idempotent), and `resolveAvatar`, `AvatarWithFallback`'s `avatarUrl` and the hub bylines already call it. A null `discordAvatarUrl`, an expired signature or a proxy 404 falls back to the same initials disc — no extra state. The initials disc is `text-secondary` on `bg-overlay`, one tier louder than muted: `text-muted` on overlay missed AA in 8 themes (6.00–9.44 light, 5.98–8.13 dark after; ROK-2445). The hand-rolled username-initial discs (header `UserMenu` + impersonation row, `more-drawer`, player cards, `NewMembersSection`, `UserInfoCard`) follow the same tier. The roster `UnassignedBar` (`components/roster/`) stacks these discs; its light "Unassigned" label and "+N" overflow disc read `var(--color-muted)` (5.10–6.92), never a hardcoded slate. |
| `member-combobox.tsx` → `MemberCombobox`, `MemberOption` (ROK-2095; promoted from the Valheim owner search, ROK-1836) | `components/shared/` | **The** single-member picker: the `Combobox` over `GET /users?search` with an `AvatarWithFallback` (24px, `aria-hidden`, so the option's name stays the username) on every row, and a stale-pick guard (editing the text after a pick clears the value, so a submit never sends the wrong member). Used by Valheim "Change owner", WoW "Change owner" on the character page (ROK-2128, `plugins/wow/slots/character-change-owner.tsx`) and Admin → Hubs Create (Leader) / Transfer leader. **Wrap it in a `Field`**: its `label` prop, like `Combobox`'s, is only an `aria-label` and is never drawn. ROK-2095 shipped two unlabelled pickers whose only visible text was the placeholder. Picking several members is `InviteeMultiSelect` (`components/lineups/`), not this. Props: `value`, `onChange`, `label?`, `placeholder?`. |
| `LastUsedSigninCard` (`LastUsedSigninCard.tsx`) + `use-last-used-signin.ts` + `lib/last-signin.ts` | `pages/login/` (ROK-2370) | **New pattern: last-used sign-in card** (operator ruling 2026-11-25, Cloudflare-style) — nothing in the inventory offers "continue as this person with this method". A full-width `Button variant="bare" fullWidth` (label span `w-full`, as the hub row toggles) painted `bg-panel border border-edge rounded-xl p-3` with `AvatarWithFallback` (initial fallback), name, method line (`DiscordIcon` / `KeyIcon`, `text-xs text-secondary`), the neutral hub `Pill` "Last used" and an arrow; a ghost `sm` "Not you?" sits outside it. Below: the Add Character "or" divider and a ghost "Sign in another way" toggle hiding the provider buttons + disclosure. The marker (`rl_last_signin`, localStorage) holds method + name + avatar URL only — never a token. The Google variant (ROK-2371) shows the `GoogleIcon` mark and "Google" as the method line. Tokens only. | The login page only |
| `ForeverPortraitFallback` / `ForeverPortraitTile` (`components/forever-portrait.tsx`) + selector (`lib/forever-portrait.ts::selectForeverPortrait`) | `plugins/wow/` (ROK-1761) | The WoW: Forever character portrait when a character has no render (Forever has no Blizzard render; LedgerLink exports no image). Core never imports it (ROK-1733 boundary): every character-avatar surface (character page header `lg` 80px, `CharacterCardCompact` `sm`/`md`, `PlayerCard`, profile `CharacterCard`, `SignupCharacterCard`, `SelectableCharacterCard` `md`) wraps its existing avatar in the game-agnostic seam `<CharacterPortraitFallback character size>` (`web/src/plugins/character-portrait.tsx`), which renders each ACTIVE identity provider's optional `PortraitFallback` — the WoW provider registers `ForeverPortraitFallback` there — and with no active provider renders the wrapped avatar unchanged; a non-Forever character or one with an `avatarUrl` renders the wrapped avatar unchanged. Forever is decided by `resolveWowVariant` (gameVariant/ruleset, then the cached game-registry slug only when a QueryClient is in context — the `CharacterVariantBadge` rule). The tile is token-only: a `rounded-full bg-overlay border border-edge` disc with the shared class icon (`class-icons.ts`) centred, plus a race-initial badge (`bg-panel border-edge-strong text-foreground`, type ≥ `text-[0.625rem]` at `sm`, scaling to `text-sm` at `lg`) bottom-right; `role="img"` + `aria-label`/`title` = the character name (like every other avatar's `alt`). Initials come from ANY race string, split on spaces and camelCase, max 2 ("Night Elf"/"NightElf" → "NE", "Skyborne" → "S") — no race allowlist, because the addon import stores unknown race names verbatim. An empty/whitespace/null race → class icon alone; an unknown/null class, or a class icon that fails to load → the neutral person glyph in `text-muted`. Never a broken image. ROK-1747: when the race AND gender are known and map to a race icon (`lib/race-icons.ts::getRaceIconUrl` — `wow.zamimg.com` 56px `race_<token>_<male|female>.jpg`; accepts the Armory display name or the addon token, maps Undead → `scourge`; the Blizzard render CDN lacks nightelf/bloodelf/scourge, so it is not used; an unmapped race such as Skyborne or a null gender is never guessed), the `race` kind shows that icon filling the disc with the class icon as the bottom-right badge (`data-portrait="race"`); a race image that fails to load degrades to the class tile above, and a class badge that fails is hidden. The race kind needs `gender` on the subject: surfaces fed a full `CharacterDto` (page header, profile `CharacterCard`, `SignupCharacterCard`, `SelectableCharacterCard`, `CharacterCardCompact` given `character`) get it; `PlayerCard` (roster assignment payload) and flat-props `CharacterCardCompact` (event attendees) carry no gender, so they show the class tile. The same tile (`size="lg"`) also fills the character page's equipment render slot (`slots/equipment-grid.tsx`, `data-testid="equipment-portrait"`, desktop centre column + phone above the slots) when `renderUrl` is null — `renderUrl` stands in for the avatar there, so a Blizzard render always wins, and a non-Forever character without one keeps the 2-column grid. Add a new character-avatar surface by wrapping it in `CharacterPortraitFallback`, never by importing the WoW component or re-deciding Forever locally. |
| `LineupEmptyState.tsx` | `components/lineups/` | The empty-state shape (see §4.5) |
| `NotifyBell` (`components/notifications/notify-bell.tsx` + `notify-bell-panel.tsx`) with adapters `GameNotifyBell` (`pages/game-detail/`, ROK-1797) and `HubNotifyBell` (`components/hub/`, ROK-1832); `MutedGamesList` (`components/profile/muted-games-list.tsx`) | shared primitive + per-subject adapters | Per-subject notification mute: a presentational bell (`{ subjectName, muted, isReady, isPending, onToggle, settingsHref, testIdPrefix, mutedHint }`, optional controlled `open`/`onOpenChange`) that opens a popover (≥1024px) or `BottomSheet`; each adapter only feeds it from its own mute hook. Composed from `Button iconOnly`, `Switch`, `useAnchoredPopup`/`usePortalTarget`, `BottomSheet` — see §4.23 |
| `player-filters.tsx`, `pages/games/coop-filter-controls.tsx` | filter bodies | Reference implementations of `FilterPanel` children |
| `DurationPresetGroup` (`duration-preset-group.tsx`), `DurationSection` | `components/events/shared/` | Picking an event duration: a segmented `RadioGroup` 'Duration' of the presets you pass in (two lists exist: `shared/event-form-constants.ts` and `reschedule-utils.ts`) plus 'Custom'; value is minutes or `'custom'`, with an `error` slot (`role="alert"`). No asterisk — it always holds a value. `DurationSection` adds the named hr/min number fields for Custom (ROK-1649). |
| `ForeverIdentityFields` (`components/forever-identity-fields.tsx`) + helpers (`lib/forever-identity.ts`) | `plugins/wow/` (moved out of core, ROK-1733) | WoW: Forever manual character identity (ROK-1721): Region `Select` (US/EU/KR/TW, US default; `regionLocked` disables it in edit mode with a hint), Ruleset segmented `RadioGroup` (Hardcore hidden), First + Second name `Field`/`Input` pairs, a form-level `role="alert"` for "Enter a first and second name" and a muted "Shown in-game as …" preview. Pairs are `grid-cols-1 sm:grid-cols-2`, so they stack one per row below 640px; `compact` uses `fieldSize="sm"` for the inline signup form. Core forms never import it: the WoW plugin registers it as `provider.Fields` via `PluginHandle.registerCharacterIdentity`, and every manual add surface renders the provider from `useCharacterIdentity(gameSlug)` (`plugins/character-identity.ts`) in place of its Name + Realm inputs — never build a per-form copy. The provider's `formatLocation` (`useCharacterLocationLabel()`) renders "PvP (US)" where a realm would show. |
| `AddonImportDialog` (`components/addon-import/addon-import-dialog.tsx`) + its steps (`addon-import-paste-step.tsx`, `addon-import-preview.tsx`, `addon-import-result.tsx`, each with a separate `*Actions` footer) | `plugins/wow/` (ROK-1724) | Pasting a LedgerLink addon export string: paste → preview → result. `Modal maxWidth="max-w-lg"` at ≥1024px (`DESKTOP_MQ`), `BottomSheet` below; the step's actions go in the pinned `footer`; `useDirtyCloseGuard(pasted && not yet imported)`; errors are inline `danger` status banners (never toasts) and the only toast is an import that lands after the dialog was closed. Opened by the owner-only "Import string" `Button variant="secondary" size="sm"` (upload icon) that the WoW plugin puts in the generic **`character-detail:owner-actions`** slot — core's `CharacterHeader` renders that slot for the character's owner only, with `{ characterId, gameId, name, region, ruleset, gameVariant, class, level }`, and a filler self-filters (this one to WoW: Forever). The guild page reuses the dialog later (ROK-1172). A plugin link can open Add Character prefilled via router state `{ addCharacter: { gameId, name, region?, ruleset?, class? } }` on `/profile/gaming/characters` (`readCharacterPrefill`, `plugins/character-identity.ts`); the game's identity provider maps it through `fromCharacter`. **Create entry (ROK-1738):** the WoW plugin also fills the generic **`character-create:header-actions`** slot — core's `AddCharacterModal` renders it as the form's first child when creating (never editing) with `{ onClose, gameSlug }` (`onClose` closes Add Character unguarded) and shows nothing when no plugin fills it. The filler (`slots/character-create-header-actions.tsx`) renders a full-width `Button variant="primary"` "Import LedgerLink character" (upload icon) and an "or add manually" divider (`text-sm text-muted` between `border-edge` rules) while no game or WoW: Forever is picked, and opens the dialog in create mode (`POST /plugins/wow/characters/addon-import`, `useAddonImportNewPreview` / `useAddonImportNewApply`) stacked over Add Character — a `Modal` over the `Modal` at ≥1024px, `BottomSheet stacked` below. On confirm there is no result step: `useImportCreated` closes Add Character, toasts the headline and navigates to `/characters/:id`. The create preview leads with a §4.7 status banner (`addon-import-target-banner.tsx`): `success` "Creates <Name> · <REGION> · <ruleset> · Level <n> <Class>" or `warning` "Already on your account — this will update <name>". When the export carries no ruleset, the inventory `RadioGroup appearance="segmented"` Ruleset picker follows (`addon-import-ruleset-picker.tsx`: selectable rulesets only, no Hardcore, nothing pre-selected via a `''` value). Import stays disabled until a ruleset is picked, and while disabled its `aria-describedby` points at the picker's hint ("…plays on. Pick one to import."); the pick is sent only for that case. While a create-mode apply is in flight the dialog can't be closed (Escape, backdrop and × are no-ops), since its success closes Add Character and navigates. |
| `ValheimLinkTokenControl` (`slots/valheim-link-token-control.tsx`) + `ValheimLinkTokenDialog` + `ValheimLinkTokenConfirm` | `plugins/valheim/` (ROK-1833) | **New pattern: a plugin-filled slot on the Pelican admin server row** — nothing in the inventory let a game plugin add a control to a game-server admin row. Core's Pelican row renders the generic **`pelican-server:row-extras`** slot with `{ serverId, gameId, serverName, inline? }` — a `Mod link` table cell at ≥1024px (`inline: true`) and the phone card's last block — and Pelican stays game-agnostic. The Valheim filler reads one admin list query for the whole table (a refusal renders nothing; a row not mapped to Valheim gets a disabled `Generate token` with a tooltip): `none` → muted "Not connected" + `Button variant="secondary" size="sm"` Generate; `active` → `StatusChip tone="success"` "…ab12" + "Active since <date>" + `warning-soft` Rotate / `destructive-soft` Revoke, each behind a confirm (`Modal` ≥1024px, `BottomSheet` below); `revoked` → `StatusChip tone="neutral"` + Generate. The **show-once secret dialog** (the §3.1 `ShowOnceSecretDialog` since ROK-2263; Valheim adds only the Server ID field and the setup notes) carries a §4.7 `warning` banner, read-only Server ID `Input` + `CopyButton`, the token in a read-only `PasswordInput` (hidden by default) + a Copy `Button`, and the mod setup notes in the §4.7 neutral instruction callout (`ValheimModInstructions`: the `[RaidLedger]` config block with a `CopyButton` — the copy carries the token, the drawn block never does — a numbered list of restart / rotation / rebuilt-instance / item-catalogue / opt-out notes, the external runbook link, and the ingest endpoints; the Rotate confirm points back to it); until the token is copied every close path asks "Leave without copying the token?" / Stay / Leave (`useDirtyCloseGuard`, the backup reset idiom). The raw token lives only in component state. Errors are inline `danger` banners; the only toast is a successful Revoke. |
| `CharacterDetailAdminActions` (`slots/character-detail-admin-actions.tsx`) + `hooks/use-unlink-addon-character.ts` | `plugins/wow/` (ROK-1756) | Admin recovery for a squatted LedgerLink character. The WoW plugin fills the generic **`character-detail:admin-actions`** slot — core's `CharacterHeader` renders it (in a `mt-3 flex flex-wrap items-center gap-2 empty:hidden` row, like owner-actions) for an admin viewer only (`isAdmin()`, mirrored by the API's `AdminGuard`), with `{ characterId, name, addonLinked }`; a filler self-filters, this one to `addonLinked === true` (the API answers 409 without a GUID). The filler is a `Button variant="destructive-soft" size="sm"` "Unlink character" (link-slash icon) that opens a confirm `Modal` "Unlink <name>?" whose footer is Cancel (`secondary`, disabled while pending) + `destructive` "Delete character" (`loadingLabel` "Deleting..."); the modal can't be closed while the request is in flight. Success toasts, invalidates the character queries and navigates to the former holder's profile; a 404/409 toasts the API message and stays. The response never carries the GUID. First admin-only plugin slot — owner-only actions go in `character-detail:owner-actions`, never here. |
| `CharacterDetailReadOnlyActions` (`slots/character-detail-read-only-actions.tsx`) + `RosterMemberPill` (`pages/character-detail-read-only.tsx`) + `CharacterLink`'s `unlinkedTo` (`components/hub/character-link.tsx`) | `plugins/wow/` + core (ROK-2149) | The read-only roster-member page (`/characters/...` for a hub roster member with no Raid Ledger character). Core's `CharacterHeader` shows a neutral `StatusChip` **"Roster member"** pill (§4.3) and renders the generic **`character-detail:read-only-actions`** slot (same action row as owner-actions) with `{ rosterMemberId, canClaim, fromClaim, gameId, name, layout }`. The WoW claim CTA (Ruleset `Select` + primary "Claim this character") mounts ONLY there — never through `character-detail:owner-actions` / `admin-actions` — and reuses the Guild-roster list's one claim path (`roster-claim-handler.ts`). It stays disabled until the viewer's characters load (an unknown list must not claim as main), and a failed load shows a `text-sm text-danger` line. `CharacterLink` takes an optional `unlinkedTo` (the caller builds the path, so core stays game-agnostic): an unlinked roster name links there instead of rendering as plain text; omitted = plain text as before. Claim lists (`roster-claim-list.tsx`) link each name — plus a phone-only (`sm:hidden`) ghost `sm` **"View"** button — to the same page with `?from=claim`, where it reads as the confirm step: "This is my character — claim it" + a secondary Back. Tokens only. | A read-only view of an entity the viewer can act on without owning it — put the action in a dedicated read-only slot, not an owner/admin one |
| `RoleSummary` (`hub/role-bits.tsx`) + `wow-role-filter.helpers.ts` | `plugins/wow/` (ROK-2172) | The WoW guild's Tank / Heal / DPS count pills (36px, `rounded-lg`, role-coloured border from `ROLE_META[role].cls`). Read-only by default; opt in per caller: `hrefFor` makes each pill a plain `<a>` (the Overview Members card links to `#members?role=<role>` — plain, because `useHashTab` follows `hashchange`; `tabFromHash` ignores the `?role=`), `onToggle` + `selected` make each an `aria-pressed` toggle (the Members band). Accessible name "Show N Tank members", `FOCUS_RING`. Unpressed = `bg-panel hover:bg-overlay` with the role border; pressed = the §4.3 `FilterChip` ON treatment from `FILTER_CHIP_ON_FILL` / `_EDGE` / `_LABEL` (amber fill, amber border replacing the role border, amber count + label; the role icon keeps its colour). Read-only (no link, no toggle) when the viewer has no member rows (a visitor on a members-first hub). The Members band comes from the hook through core's generic `HubMemberFilters.summary` (replaces `membersSummary`), so the band and the panel's Role chips share one filter state; the hook seeds that state from `?role=` on mount and mirrors a single-role filter back with `replaceState`. | Count pills that jump to or toggle a filter on the same list — not a page's whole filter set (§4.1) |
| `ForeverTalentGrid` (`components/forever-talent-grid.tsx`), rendered by `ForeverTalentDisplay` (`components/forever-talent-display.tsx`) + tree names (`lib/forever-talent-trees.ts`) | `plugins/wow/` (ROK-1744) | WoW: Forever addon talents laid out as in game: three sub-trees side by side at ≥`md`, stacked below; each a `text-sm` heading (class tree name in tab order, "Tree 1/2/3" for an unknown class) + `font-mono` spent, then a `grid-cols-4` CSS grid with one row per tier, each node placed by `row`/`col` (empty positions render nothing). Cells are token-only: ranked `bg-overlay border-edge text-foreground`, maxed `border-edge-strong font-medium` (no Classic gold), rank 0 `bg-panel border-edge-subtle text-dim`; the name wraps (`block break-words hyphens-auto`, never truncated — ROK-1758, operator ruling) and the cell's `title` still carries it in full. `ForeverTalentDisplay` heads it with Σ rank, the `text-xs text-muted` "via addon · <date>" line and the shared `WowheadCalcLink` (plain Forever calc, never an iframe); a snapshot without positions falls back to `TalentPillSection` pills ("<name> <rank>/<max>" + a muted "+N unnamed talents") or a one-line summary. **ROK-2146:** when the static Forever table (`lib/talent-data/forever/<class>.json`, one lazy chunk per class via `lib/forever-talent-table.ts`) has the class, `ForeverTalentDisplay` draws `ForeverTalentTree` (`components/forever-talent-tree.tsx`) instead: every talent of the three trees as a zamimg icon link at its tier/column (44px phone, 36 `md`, 32 `lg` beside the sidebar, 40 `xl`; `data-wowhead="spell=<id>&domain=forever"`, named "<talent> <rank> of <max>"), spent = `border-warning` + a `text-warning` `x/y` badge (talent gold through the warning token so it flips to amber-800 in light schemes), unspent = `grayscale opacity-40` + a `text-dim` `0/y` badge, 2px prerequisite arrows (`bg-warning` once the dependent talent is spent, else `bg-edge-strong`), a tree header with name + points; three trees side by side (wrapping) from `md`, below it a segmented `RadioGroup` "Talent tree" (labels "<tree> <points>", kept short so three fit one row at 375) opening on the most-points tree, re-picked when the points change. While the lazy table loads it shows `ForeverTalentTreePlaceholder` (a tree-height `bg-overlay animate-pulse` block, `role="status"`), never the old grid/pills; those render only when the class has no table (`peekForeverClassTable` makes a revisit draw at once). Unmatched ranked nodes stay under "Other talents". The header link reads "Open Wowhead calculator" for Forever. New pattern: ForeverTalentTree — a Wowhead-calculator talent tree; the grid above has no icons, unspent talents or arrows. |
| `ShowAllToggle` (`components/show-all-toggle.tsx`) + `useRowCap` (`hooks/use-row-cap.ts`) | `plugins/wow/` (ROK-2146) | Caps a long list at 5 rows: `useRowCap(rows, 5)` returns the visible slice + `expanded`/`toggle`; under the list a text button "Show all N" / "Show fewer" with `aria-expanded` and `aria-controls` → the list's `useId` id. Used by the quest log and each completed-quest group. Demo: `/dev/design-system` Primitives → "ShowAllToggle — 5-row list cap" (`web/src/dev/design-system/row-cap-demo.tsx`). New pattern: ShowAllToggle — a row cap with a disclosure toggle; nothing in the inventory caps a list in place (pagination and `BottomSheet` move the user elsewhere). |
| `StackBlock` (`admin/addon-errors-detail.tsx`) | `plugins/wow/` (ROK-2099) | **New pattern: a copyable monospace stack block** — nothing in the inventory shows a long verbatim text blob. A header line (`text-xs font-semibold uppercase tracking-wide text-secondary` label + `CopyButton label="Copy"` at the right), then a `<pre>` with `max-w-full overflow-x-auto whitespace-pre rounded-lg border border-edge bg-panel p-3 font-mono text-xs text-foreground` — it scrolls sideways inside itself, never the page. Revealed by an expandable row: the Addon errors message is a `Button variant="bare"` toggle with `aria-expanded` and `aria-controls` (only while open) → the detail row's id; one row open at a time. Used once, on Admin → General → Addon errors; **promote it to `components/ui` when a second surface needs one**, not before. |
| Character sections layout A (`slots/character-detail-sections.tsx`) | `plugins/wow/` (ROK-2146) | One tree at every width, CSS only: at ≥`lg` a `flex-1` main column + a `w-80` `<aside>`; below `lg` both columns are `display: contents` and `max-lg:order-*` on the Quests / Guild recommends wrappers puts them after the reference panels. Wrappers carry `empty:hidden`; the sidebar hides when every child is empty. Core's character page widens to `max-w-7xl` through `has-[[data-sections-column=sidebar]>:not(:empty)]` — a plugin slot opts in by rendering a non-empty sidebar, core holds no WoW knowledge. Equipment inside it is an `@container` and switches to its 3-column render at `lg:@3xl` (panel ≥ 48rem), not at the viewport alone. |
| `CharacterQuestsSection` (`components/character-quests-section.tsx`) + `character-quest-log.tsx`, `character-completed-quests.tsx`, `hooks/use-character-quests.ts` | `plugins/wow/` (ROK-1745) | WoW: Forever quest tracking on the character page, rendered by `CharacterDetailSections` after Talents and before Professions. Same card chrome as Talents (`bg-panel border border-edge rounded-lg p-6`, `h2` "Quests") with a `text-xs text-muted` summary "N completed · M known · via addon · <date> · T quests total" (`lib/addon-source-line.ts::formatAddonSourceLine`, shared with the Equipment source line). **In progress (k):** the objective checklist pattern: each quest title + Wowhead link (`quest-card__name` / `quest-card__wowhead-icon` classes from `slots/quest-prep-panel.css`, not the quest-card components), an `<ul>` of objectives where done = `text-success` + `aria-hidden` ✓ + sr-only "done" and open = `text-warning`, with `have/need` appended in `font-mono`; rows `flex-wrap`. **Completed dungeon quests:** one `ScrollCollapsible defaultOpen={false}` per instance titled "<Instance> · c/k"; rows name + `(LvN)` + Wowhead link, and when the chain has >1 step a `quest-prereq` line with `quest-prereq__step` + `text-success`/`text-warning`. No overlap → "0 of M known dungeon quests". Renders nothing while loading, on error or on `{ quests: null }` (no skeleton), and requests only for the `wow_forever` variant. |
| `DungeonPlannerTab` (`hub/dungeon-planner/dungeon-planner-tab.tsx`) + `GroupChips` (`character-picker.tsx`), `DungeonPicker` / `WowheadLink` / `CopyLinkButton` / `CreateEventButtons` (`planner-controls.tsx`), `LevelsList` / `QuestBreakdown` (`planner-breakdown.tsx`), `QuestRow` (`planner-quest-row.tsx`), state in `use-planner-state.ts` + `planner-url.ts` | `plugins/wow/` (ROK-2216; approved prototype ROK-2207) | The WoW: Forever **guild** hub's "Dungeon planner" tab (`#dungeon-planner`, order 12): one dungeon from `useWowInstances('wow_forever','dungeon')` (inline list at ≥1024px, `Select` below; "levels unverified" `text-xs text-dim` only when `levelSource !== 'in_game'`), up to 5 roster picks as `RemovableChip`s via a `Combobox` in a `Field` (unclaimed = `text-dim` "no quest data", kept in the link), level fit as `StatusChip` (in `success`, below `warning`, above/unknown `neutral`), quests in the event page's grouping from `slots/quest-prep-groups.ts`. Two columns at ≥1024px (§4.18), stacked below with the Create-event set in a sticky bar docked above the phone bottom bar (`bottom-[var(--bottom-nav-clearance)] md:bottom-0`, `z-10`), whose containing block is the planner body only, so it stops where the planner ends and never covers the Suggested groups below it (ROK-2255); picks that can't be invited are listed by why ("has no linked character" / "is no longer on the roster"); the guild-faction header pill is the hub `Pill` (`faction-*` tone); a failed plan or quest read is a §4.7 `DialogBanner` `danger`; Copy link shares the URL's own tokens and reads "Copied" for 2s. The URL is the plan (`?d=&c=`, written with `replace`). **New pattern: per-quest character chip row** — inside the event page's quest grouping, one `StatusChip` per picked claimed character (`QUEST_STATE_META`), a neutral "n/a" chip where the character can't take the quest (never "Missing"), and the `!` unmet-prerequisite marker; the event page shows only "Covered by" for one character and the hub Dungeon quests matrix has no grouping, so neither fits. Tokens only. |
| `SuggestedGroupConfirm` (`hub/suggested-groups/suggested-group-confirm.tsx`) | `plugins/wow/` (2026-11-19) | Suggested group phone confirm: a `BottomSheet` confirm (secondary Cancel + primary Continue in the pinned `footer`) before Schedule / Poll below `DESKTOP_MQ`, because the full-width stacked actions are easy to mis-tap on phones; desktop acts directly (Schedule stays the Create Event link, Poll opens the modal). Title "Schedule <dungeon>?" / "Start a poll for <dungeon>?", body = the five players' names + the `text-sm text-muted` invite note. Mounted only while asking, so a list of cards never holds a sheet per card. New pattern: a phone-only confirm before a non-destructive action — nothing in the inventory guards a mis-tap on a stacked full-width action row. |
| `EscortChip` (`lib/escort-chip.tsx`) | `plugins/wow/` (ROK-2224) | The "Escort" marker on an escort quest wherever a quest is listed: dungeon planner quest rows, event Quest Prep cards, and the hub Dungeon quests matrix (column headers + phone rows). A thin wrapper over `StatusChip tone="warning"` with a `title` explaining the rule; renders nothing unless `isEscort` (on `DungeonQuestDto` / `EventQuestReadinessDto.quests[]`) is true. The visible word carries the meaning, not the colour. |
| `CharacterAttunements` (`components/character-attunements.tsx` + `character-attunements.helpers.ts`) | `plugins/wow/` (ROK-1927) | **New pattern: attunement step checklist** — the own-view "Attunements" block (`h3`) at the end of `CharacterQuestsSection`. One `divide-edge` row per attunement: a native `<details>` whose 44px `summary` reads "<Instance> — k of N steps" + a state `StatusChip` (`success` Attuned / `warning` In progress / `neutral` Not started / No data), open by default only while in progress; an optional `text-xs text-muted` "Level 52 — needs 55" note; then an ordered `<ol aria-label="<Instance> steps">`: done steps `text-success` + `aria-hidden` ✓, the first incomplete step `font-medium text-foreground` + a `warning` "Next" `StatusChip`, the rest `text-muted` with their position. A `text-xs text-dim` source line closes the block; an empty list shows the §4.5 "Attunement data for Forever isn't verified yet." sentence. Why not `ScrollCollapsible`: its header is a title only, and the row needs the state chip beside the summary. Copy it for any ordered quest/step chain with a per-step done state. |
| `CharacterLockoutsSection` (`components/character-lockouts-section.tsx`) + `lib/lockout-reset.ts` | `plugins/wow/` (ROK-1743) | WoW: Forever saved instances from the addon snapshot (`CharacterDto.lockouts`), rendered by `CharacterDetailSections` after Quests and before Professions. Same card chrome as Quests/Talents (`bg-panel border border-edge rounded-lg p-6`, `h2` "Saved instances") with a `text-xs text-muted` source line from `formatAddonSourceLine`. `<ul className="space-y-2">` of `data-lockout-row` `flex-wrap` rows: name (`text-sm text-foreground break-words`) · difficulty (`text-xs text-muted`, omitted when null) · `killed/total` in `font-mono` (`text-success` when cleared, else `text-muted`; sr-only "bosses killed") · "Resets in 3d 4h / 5h 12m / 12m / <1m" (`text-xs text-muted ml-auto`, `formatResetIn` reusing `lib/format-duration.ts` under a day). One `useNowTick` clock drops rows whose reset passes while the page is open. Renders nothing when `lockouts` is absent or every lockout has expired (no empty state). |
| `StatDeltaChips` (`components/stat-delta-chips.tsx`) + `lib/item-stat-diff.ts`, `lib/item-compare-slots.ts`, `lib/loot-compare-model.ts` | `plugins/wow/` (ROK-2176) | **New pattern: per-stat delta chips** — a numeric diff between two objects (a boss-loot drop vs the viewer's equipped item); nothing in the inventory renders one. On each Boss & Loot row after the `item-comparison__delta` iLvl change: rounded-full `0.6875rem` chips "▲ +12 Stamina" / "▼ −1% Crit", `--color-success` / `--color-danger` text on the same token at 10 % (`color-mix`), `data-tone=up|down`. Desktop shows every non-zero change; phone (`useMediaQuery('(max-width: 768px)')`) the 3 largest |stat changes| — ARMOR, BONUS_ARMOR and DPS never rank but count — then a `+N more` `<button>` chip (`bg-panel border-edge-strong text-foreground`) calling `onOpen` (the compare popup). The compare target (weaker ring/trinket, Main Hand + Off Hand summed under Two-Hand loot, vs-two-hander, empty under a two-hander) shows as a `text-muted` `item-comparison__target` label; a side without stats shows the italic `item-comparison__note` "Stats not synced" (TBC/Wrath/Cata loot: "Stats aren't available for this expansion") instead of chips. `ItemComparison` takes `compareLabel` / `deltas` / `statsNote` / `onOpen`; only `ItemCompareRow` passes them (boss loot AND quest rewards, ROK-2186). The iLvl delta classes moved to the same two tokens. | A drop-vs-equipped stat diff on a row; the full per-stat comparison lives in the popup |
| `ItemDetailBody` (`components/item-detail-body.tsx`) + `item-detail-sections.tsx`, `lib/item-detail-view.ts` | `plugins/wow/` (ROK-2176) | One WoW item body for an equipped item OR a boss-loot drop (`toDetailItem` normalises both; stats/armor/DPS from `itemStatsView`, so the popup shows the numbers the deltas came from): header (icon, quality name, iLvl), binding, slot/type, armor, weapon damage + DPS, stat lines, effect/enchant lines, sockets, requirements and a **"View on Wowhead" `<button type="button">` → `window.open(url,'_blank','noopener,noreferrer')`** (never an `<a href=wowhead…>`: Wowhead's global `tooltips.js` binds to those and spawns a second overlay). Optional `deltas` (`StatDelta[]` keyed by `key`, `ARMOR`/`DPS` included) put a right-aligned `LineDelta` on each stat, armor and DPS line — `▲ +12` `text-success`, `▼ −4` `text-danger`, `= same` `text-muted` (`data-testid="line-delta"`, `data-tone`) — and list equipped-only stats struck through, "(equipped only)". Quality name/border colours are the pre-existing WoW quality classes moved from `ItemDetailModal`. `ItemDetailModal` (character page) renders it on the shared `Modal` (`max-w-lg`, slot-name title, ←/→ pager row). | Any full WoW item readout; reuse it instead of another item popup |
| `ItemCompareDialog` (`components/item-compare-dialog.tsx` + `item-compare-table.tsx`) | `plugins/wow/` (ROK-2176) | Boss-loot drop vs the viewer's equipped item(s), one popup opened by tapping the loot card OR the equipped card (`ItemCompareRow` owns `open`). ≥769px (operator-approved prototype A): shared `Modal` `max-w-2xl`, title "Compare: <slot>", both item heads in a `grid-cols-[1fr_1fr_4.5rem]` row (tag "Loot" | tag "Equipped" + compare label | "Change"), then ONE aligned semantic `<table>` (sr-only `<caption>`, `th scope="col"`/`scope="row"`, `scope="colgroup"` group rows on `bg-panel`): label | Loot | Equipped | Δ — Item level (Δ), Binding, Slot / type, a "Weapon" group (Damage, Speed, DPS Δ) when either side is a weapon, Armor (Δ) when either has armor, a "Stats" group with one row per stat key in the union (`text-dim` "—" where a side lacks it, a `LineDelta` per row), Effects / Enchant lines, Requires level; cells `border-b border-edge`, numbers `tabular-nums`. Footer: "Loot on Wowhead ↗" / "Equipped on Wowhead ↗" `Button variant="bare"` (window.open noopener, never an anchor). ≤768px (`useMediaQuery('(max-width: 768px)')`): `BottomSheet` (`maxHeight="85vh"`) stacking "This drop" (per-line deltas, iLvl `LineDelta` beside the tag) over "Equipped (<label>)". Tags `text-[0.625rem] uppercase tracking-wider text-dim`. A side without stats gets a muted `bg-panel text-muted text-xs rounded-lg` note "Stats not synced" (TBC/Wrath/Cata loot: "Stats aren't available for this expansion") in its own column (`data-side`); the iLvl delta still shows. While open it sets `body[data-wow-popup-open]` (`useHideWowheadTooltips`) so `wow-item-card.css` hides `.wowhead-tooltip` above it. Mounted from a row ⇒ default z-index; opened from inside another Modal the desktop `Modal` would need `zIndex={Z_INDEX.MODAL_STACKED}` and the phone sheet `stacked`. | A two-object comparison popup |
| `ItemCompareRow` (`components/item-compare-row.tsx`) + `lib/quest-reward-loot.ts` | `plugins/wow/` (ROK-2186) | THE WoW item row for a drop or reward against the viewer's gear: `WowItemCard` (tapping it opens the popup) + the `ItemComparison` "Equipped:" block with `StatDeltaChips` + `ItemCompareDialog`, all from one `lootComparison` (same slot mapping, deltas and popup). `data-testid="item-compare-row"`, wrapper `.quest-reward-item-wrapper`; `children` carry per-surface metadata (boss loot's class badge + drop rate), `className` the dimmed state, `links` overrides the expansion-derived Wowhead link. **Two users:** `BossLootBody` (Boss & Loot rows) and `QuestCard` (choice + guaranteed rewards, mapped via `questRewardAsLoot`: UPPER_SNAKE slot → loot slot name, quality → loot enum, missing tooltip → "Stats not synced"). No character ⇒ no block, no popup. `item-compare-row.guard.test.tsx` fails if either surface imports a row piece directly. | Any WoW item row compared against equipped gear — never compose card + comparison + dialog by hand |
| `ThreadMessageRow` (`ThreadMessageRow.tsx`) + `DiscordText`, `discord-markdown.helpers.ts` | `components/discord/` (ROK-1483; reused outside threads by ROK-1788) | Rendering ANY mirrored Discord message read-only: avatar/initials, author, relative time, `(edited)`, safe Discord-markdown body, attachment links, reaction counts. An `<li>` chip (`bg-overlay`) — put it in a `<ul>`. Surface-specific extras (the guild channel mirror's embed block, `guild-discord-mirror.tsx`) go in its optional `children` slot, rendered under the body — never fork the row. The folder is under `read-only.guard.test.ts`: no write affordance, no hardcoded colour. |
| `DiscordMarkup` (`DiscordMarkup.tsx`) + `discord-markup.parse.ts`, `discord-markup-time.ts` | `components/discord/` (ROK-1878) | Discord's inline dialect as an inline fragment — bold, italic, `__underline__`, strike, code, `\` escapes, links via the contract's `isSafeMarkdownHref`, `<t:UNIX:STYLE>` in the viewer's locale (`R` = relative), `<@id>`/`<@&id>`/`<#id>` as `@name`/`@user`/`@role`/`#channel` (never a raw id), `<:name:id>` as `:name:`. React elements only. Use it for any Discord-sourced text outside the thread viewer (the guild mirror's content, embed title and description — passed to `ThreadMessageRow` via its `body` prop). NOT for hub posts (`MarkdownInline` — `__x__` means bold there). | `text`, `mentions?`, `channels?` |
| `MapViewport` (`map-viewport.tsx` + `use-map-viewport.ts`, `map-viewport.math.ts`), `FogCanvas` (`fog-canvas.tsx`, `fog-theme.ts`), `PinLayer` (`pin-layer.tsx`, `pin-types.ts`), `MapControls` / `LayerSwitches` (`map-controls.tsx`), composed by `ValheimMapView` (`valheim-map-view.tsx`) | `plugins/valheim/map/` (ROK-1837) | **New pattern: a pannable/zoomable layered image viewport** — nothing else in the inventory pans or zooms (`SocialGraphCanvas` is a force graph, `ScreenshotGallery` a lightbox). `MapViewport({ contentSize, label, onCommands, children: (viewport) => … })` is a `role="application"` surface (`aria-roledescription="map"`, focusable) that pans on pointer drag, pinch- and wheel-zooms about the pointer, and takes arrow / `+` / `-` keys; its children sit in ONE `contentSize`² texture-space layer under a single `translate() scale()`, so the base `<img>` (absolute 0,0, `contentSize` square), the `FogCanvas` mask and the `PinLayer` stay aligned at every zoom. Unexplored fog is fully opaque, and the base-map bytes are masked server-side per viewer (ROK-1949), so no terrain ships outside the viewer's explored set. Hand-rolled — no gesture/map dependency. `onCommands` hands `{ zoomIn, zoomOut, fit }` to `MapControls` (icon-only 44px buttons + the layer `Switch`es inline ≥1024px, a "Layers" `BottomSheet` below). An optional `frame` (ROK-2028 — a texture-px box, the Map tab passes the personal fog's `exploredBounds`; `null` = nothing explored) sets the opening view and what Fit (and `0`) return to: the box fills the view with 15% padding per side, capped at 3 screen px per texel, never below the whole-world fit; `null` opens at 2× fit on the world centre; without `frame` Fit is the whole world. A frame that lands after the user panned/zoomed keeps their view. The Map tab's Character/World pickers (inline labels) start the filter toolbar row, so picker, summary and the ≥1024px Filters funnel share ONE row (§4.1): the tab owns that `map-filter-toolbar` row and `MapPinFilters` portals its summary + trigger into a slot after the pickers (`toolbarSlot`; omitted, it renders its own row), so the pickers keep one tree position through loading and a pick never remounts the `<select>` (focus stays). Pins are `<button>`s named "<label or type> (<type>)", counter-scaled to a constant screen size. The frame's height is the caller's. Rules: §4.25. Demo: `/dev/design-system#map-viewport`. **Chest focus marker (ROK-1889):** a Materials chest row's 44px "Map" `<a href="#map?…focus=chest:<prefab>@<x>,<z>&y=<y>">` (plain hash link, the TabRow rule; `tabFromHash` ignores everything after `?`; styled `buttonClass({ variant: 'ghost' })` like the row's own button; `y` tells stacked chests apart, and a link without it still resolves to the lowest chest) opens the Map tab centred (`commands.centreOn`, 4× fit) on a non-interactive `role="img"` marker — a 36px `bg-surface` disc with a 2px `border-success` ring and an `ArchiveBoxIcon text-success`, counter-scaled like a pin, its label ("<prefab> · 6/10 slots · Iron ×12") always shown; a `bg-panel border-edge` status line above the map names the chest, or says it is not there (a hidden personal chest reads exactly the same). **Scanned-portal pin (ROK-1946):** the server's portal scan is drawn by the same `PinLayer` as reserved type `rl:scanned-portal` — an `ArrowsRightLeftIcon text-success` on the standard pin disc with a 2px `border-success` ring (`PinStyle.ring`) instead of the 1px `border-edge-strong`, so server data reads apart from hand-placed pins; named "<tag or Unnamed portal> (Scanned portal)", filtered by its own "Scanned portals" chip. **Chest pin (ROK-1859):** the container scan (the existing `/containers` read, so its privacy) is drawn by the same `PinLayer` as reserved type `rl:chest` — an `ArchiveBoxIcon text-warning` on a 2px `border-warning` ring (`PinStyle.ringTone`), named "<display name> (Chest)" ("Wood chest 2 · Base near x 3, z 53"), filtered by a "Chests" chip; with `PinLayer`'s `onOpen` a tap/Enter opens the Materials `ChestDetail` (`aria-haspopup="dialog"`, Modal ≥1024px / BottomSheet below) instead of the label — mounted outside `MapViewport`, since React events bubble through a portal to the viewport's pan/zoom handlers. |
| `PinFilterBar` (`pin-filter-bar.tsx`, state from `usePinFilter` in `use-pin-filter.ts`, URL rules in `pin-filter.ts`) | `plugins/valheim/map/` (ROK-1930) | Not a new pattern: the status line above a filtered map, built from inventory pieces — a `role="status"` `text-sm text-muted` line ("Showing this character's death pins" / "Showing every player's death pins", plus a `text-foreground` "No death pins on this map yet." when the filter draws nothing) and a `Button variant="ghost" size="md"` "Show every pin" that clears `?pins=`. Same idiom as the chest focus status line in the row above; reuse it for any later "this map is filtered" line rather than a banner (§4.7). Scope is in the URL: `?pins=death&vc=<id>` = one character, `?pins=death` without `vc` = every player (Show all); a world pick in Show all keeps Show all, a character pick writes `vc` (`writeSelection`). Rendered only while the filter is on. |
| `GuildMeter` (`guild-meter.tsx`) | `components/hub/events/` (ROK-1787; adopters ROK-1840, ROK-1930, ROK-1921) | A thin quantity/progress bar: `role="meter"` with `aria-label`/`aria-valuenow`, `h-1.5 rounded-full bg-overlay` track, `tone` fill — `success` (default, `bg-success`), `warning` (`bg-warning`), or `neutral` (`bg-secondary`, ROK-1905: a plain count that is neither good nor bad, e.g. the Forever class breakdown — never paint a count green), `pct` clamped 0–100. Use it for ANY proportion bar (raid roster fill, the §4.24 setup-checklist progress, the §4.27 Valheim Deaths card) instead of hand-rolling a track + fill. |
| `RankedMeterRow` (`ranked-meter-row.tsx`) | `components/hub/` (extracted from the ROK-1787 attendance leaderboard by ROK-2148; adopters: core Attendance leaderboard, Forever Guild contributions "Top givers") | The shared ranked leaderboard row: a rank column, the name (`CharacterLink`, optionally followed by a chip such as a success `StatusChip` "You"), a right-aligned `text-xs text-secondary` figure, and a §3.2 `GuildMeter` under the name scaled by the caller. With no `badge` the rank column is a muted `w-5 text-right text-xs font-semibold` number; a `badge` node replaces it. `as="div"` for a row outside the `<ol>` (the viewer's own rank under a `border-dashed border-edge` rule). Tokens only. Sample: `/dev/design-system` → "Pattern — meter tones and CSS histogram" → Ranked leaderboard row. | Any top-N ranking of players by a figure — reuse it instead of hand-rolling rank + name + count + meter |
| `CharacterOwnerName` + `OwnedCharacterLink` (`character-owner-name.tsx`) + `character-owner-name.helpers.ts` (`ownerFor`, `characterOwnerText`, `OwnerNamesContext` / `useOwnerFor`) | `components/hub/` (ROK-2387; adopters: Pelican Members character cell + Recent arrivals, WoW Members tab, Recent dings, Ready check, Dungeon quests, Contributions, Raids bench, core Attendance leaderboard, Valheim Deaths, characters list and map pins, WoW roster-insights widgets, Suggested groups, Dungeon planner) | **New pattern: owner Discord name after a hub character name** — `Thrall (roknua)` so members can tell who plays which character. Wrap the existing name node (`CharacterLink`, `Link` or text) as `name`; the parenthetical is `text-xs text-muted`, `aria-hidden`, with an `sr-only` ", Discord roknua" so screen readers hear "Thrall, Discord roknua". At 375 px the name is `shrink-0` and the Discord part `min-w-0 truncate`s first. An absent/blank label renders the name alone (never an empty `()`). A widget publishes its response's `ownerDiscordNames` map once with `OwnerNamesContext.Provider`; rows read it with `useOwnerFor()(characterId)` (Valheim ids are stringified). `OwnedCharacterLink` is the shortcut for the common case: a `CharacterLink` whose owner comes from the surrounding `OwnerNamesContext`. The API only sends names to members/staff — never compute one client-side |
| `RankBadge` (`contributions-rank.tsx`) | `plugins/wow/hub-widgets/` (ROK-2148) | **New pattern: medal rank badge** — the `RankedMeterRow` `badge` for a leaderboard that celebrates its top three (the plain row has only a number). A 24px round badge (`h-6 w-6 rounded-full border text-xs tabular-nums`): #1 a crown on `text-warning bg-warning/10 border-warning/40`, #2 `text-secondary bg-secondary/10 border-edge-strong`, #3 `text-class-warrior bg-class-warrior/10 border-class-warrior/40` (bronze; first use of the class token beyond a dot, operator-approved in the mockup — a theme that remaps `class-warrior` moves the bronze with it), #4+ a plain `text-dim` number. The same card's "Mailworthy users" name chips are `rounded-full border-edge bg-panel` pills with a `bg-overlay` initial. Tokens only. | The top-three medals of a ranking; everything else uses the plain `RankedMeterRow` number |
| `ItemTile` / `EmptyItemTile` (`character/item-tile.tsx`) + `ItemIcon` (`item-icon.tsx`), `ItemDetail` (`item-detail.tsx`), helpers (`item-icon.helpers.ts`) | `plugins/valheim/` (ROK-1836) | **New pattern: a slotted game-item cell** — nothing in the inventory draws an item in a slot. A 44px (`h-11 w-11 rounded-lg border`) `button` with `bg-warning` quality pips, a stack count, a `GuildMeter` durability bar and an equipped corner; `aria-label` = name, stack, quality, durability %, equipped — each only when it applies (`itemAriaLabel`). Quality shows up to five pips; above five, one pip + "×q" so quality 10 still fits the tile. The desktop popover is clamped inside the viewport (`popover-clamp.ts`: shifts left at the right edge, flips above near the bottom). Inside the inventory grid the tiles share ONE tab stop (roving tabindex, `use-roving-grid.ts`: arrows, Home / End); EAQS bands are `rowgroup`s named by their label, never rows. **Fallback ladder (D7, `resolveItem`):** catalogue name + drawable icon (a `file` icon always; an atlas sprite only once the atlas blob is ready — `spriteGeometry` positions it, `role="img"`) → catalogue name + up-to-two initials (also when a file `<img>` fails to load) → the raw prefab id on a neutral tile (`kind: 'unknown'`, no wiki link). Never a broken image. The authorised blob (atlas/file) is fetched ONCE per page through `useValheimBlobUrl` (TanStack-query backed, object URL revoked in its effect) — never a second blob hook. Clicking opens `ItemDetail`: an anchored popover at ≥1024px, a `BottomSheet` below (§4.4), with the D11 "Open on the Valheim wiki" link-out (`valheimWikiUrl`: spaces → `_`, URL-encoded; `target="_blank" rel="noopener noreferrer"`). An empty slot is `EmptyItemTile` — the same geometry, `border-dashed border-edge bg-transparent`, not interactive. When the sheet references items but ships no catalogue, `MissingCatalogueBanner` (`role="status"`, neutral `bg-panel border-edge text-muted` + info icon, `data-testid="valheim-missing-catalogue"`) names the game version and every tile falls to the prefab rung. **ROK-2058:** when the names come from another game version's catalogue (`catalogueGameVersion` ≠ `gameVersion`, the server hasn't re-sent its list after a patch), the banner steps down to a quieter `role="status"` `text-xs text-muted` status line (`data-testid="valheim-catalogue-fallback"`, no panel) naming both versions; items missing from that catalogue keep the prefab rung. Same idiom as `PinFilterBar`'s status line. |
| `ValheimMaterialsTab` (`materials/valheim-materials-tab.tsx`) + `MaterialsToolbar`, `MaterialsTotalsTable`, `PersonalChestsSection`, `ChestList`, `ChestDetail`, helpers (`materials.helpers.ts`) | `plugins/valheim/` (ROK-1853) | **New pattern: a sortable totals table with a phone row-list fallback** — the inventory has no sortable data-table primitive. At ≥1024px (`DESKTOP_MQ`) a `<table>` whose column headers are `Button variant="ghost" size="sm"` sort toggles inside `<th aria-sort>` (same column flips direction; a new column starts A→Z for names, most-first for counts, `nextSort`) with a `sr-only` caption; below 1024px a `divide-y divide-edge` `<ul>` of rows (32px-ish `ItemIcon` box + name + "q1 ×1 · q2 ×3 · N chests" + total) and a "Sort by" `Select`. Search is `SearchInput`; category + "Include carts and ships" `Switch` live in the §4.1 `FilterEntry` funnel. Header line "Scanned N min ago" (`text-xs text-muted`); one §4.7 `warning` status banner; §4.5 empty state while no scan exists. Chests are ghost `Button` rows (coordinates "x 120, z −340", `StatusChip` Vehicle / Personal / Unreadable) opening the chest's `ItemTile`s in a `Modal max-w-lg` ≥1024px, `BottomSheet` below (§4.4); an unreadable chest's detail is a §4.7 `warning` status line, never the empty copy. **Selectable totals rows:** each row is a `Button variant="bare"` toggle with `aria-pressed` (the name cell at ≥1024px, the whole row below, ≥44px), selected row `bg-overlay`; selecting one refetches the chest list with `?prefab=` under a "Chests holding <name> · Clear" line (ghost `Button`); pressing it again, Clear, or a new search deselects. The chest list has its own loading line and §4.7 `danger` error, distinct from "No chests to show". Queries are viewer-scoped (`useViewerCacheScope`) and invalidated on claim/owner changes. **Trend (ROK-2014):** item rows carry the Valheim trend chip (row below the Character slots) — a "Trend" column ≥1024px, a line under the name below. |
| `ValheimPlannerTab` (`planner/valheim-planner-tab.tsx`) + `PlannerFilterControls`, `RecipeTree` / `RecipeTreeRow`, `HaveNeedBar`, `ShoppingList`, `usePlannerNames`, helpers (`planner.helpers.ts`, `planner-storage.ts`) | `plugins/valheim/` (ROK-1854) | The hub **Planner** tab (`#planner`): the ROK-1899 crafting window (next row) above the shopping list; the list filters in the §4.1 `FilterEntry` funnel; the requirement tree in the window's idle column ("What your list needs") and in each selection's "Full breakdown". The ROK-1854 `Combobox` target picker was removed by ROK-1899. **New pattern: expandable requirement tree** — the API's flat `parentId` nodes are folded client-side into nested lists whose parent rows carry a 44px `Button ghost iconOnly` disclosure (`aria-expanded`); via-chips are neutral `StatusChip`s. The have/need bar reuses `GuildMeter` (success when covered, warning when short). Shopping list per browser per server in `localStorage` (`rl.valheim.planner.<serverId>`, guarded). Tokens only.  **New pattern (ROK-1861): a non-node sub-list inside a tree row** — a recipe row spanning ≥ 2 quality steps carries `RecipeSteps` (`planner/recipe-steps.tsx`): a 44px `Button ghost sm` "N steps" disclosure (`aria-expanded`, open by default when a step is at a 1.0.20 upgrade station) over the `Branch` indent (`ml-5 border-l border-edge pl-2`), one line per step (label, neutral `StatusChip` "Upgrade station · lvl N", `text-xs text-muted` cost line) and a nested "Build <Station> (optional)" disclosure whose cost is never added to the list. Steps are not plan nodes, so no have/need bar; the plan tree's own disclosure only folds nodes. An upgrade station's item-row chip is one chip, "<Station> · Upgrade station · lvl N". | Planning a craft against the chests; reuse `RecipeTree` for any flat parent-linked requirement list |
| `SourcePicker` (`planner/source-picker.tsx`) + `useSourceChooser` / `PlannerSourcesContext` (`planner/use-source-chooser.tsx`), `planner-sources.ts`, `source-picker-focus.ts` | `plugins/valheim/` (ROK-1860) | The Planner's **source picker** — no new pattern: the §4.4 overlay split (`Modal maxWidth="max-w-md"` at ≥1024px, `BottomSheet` below; unmounted when closed) around a list `RadioGroup` (hidden legend "How to make <name>") of the item's catalogue `sourceOptions`. Each option's label is a neutral `StatusChip` station line ("Forge · lvl 2" / "By hand") + a `success` "Best guess" chip on the default + the ROK-1862 `DiscoveryChip` when `discovered === false`; its description is the cost line (`ItemIcon` + "Name × N", "Makes N"). The last option, "Use the default", clears the pick. Opened from a tree row's "+N other ways" — a `Button ghost sm` (`aria-haspopup="dialog"`, testid `valheim-planner-other-ways`, `data-prefab`) that replaces the static chip only when the catalogue offers ≥ 2 sources and a `PlannerSourcesContext` provider exists. A pick closes the picker and re-plans with `sources=`; picks persist per browser per server (`rl.valheim.planner.<serverId>.sources`); focus returns to the chip for that prefab even when the re-plan remounts the row (else the labelled tree root, `tabIndex -1`). Tokens only. | Choosing between an item's recipes/processes in the Planner tree or Full breakdown |
| `CraftingWindow` (`planner/crafting-window.tsx`) + `StationSwitcher`, `CraftModeSwitch`, `RecipeList` / `RecipeRow`, `CraftDetail` / `CraftDetailBody`, `IngredientSlots`, `CraftDetailFooter`, `CraftBreakdown`, `CraftDetailSheet`, hooks `useCraftingWindow`, `useRovingList`, `usePlannerState`, helpers (`crafting.helpers.ts`, `craft-detail.helpers.ts`) | `plugins/valheim/` (ROK-1899) | **New pattern: a game crafting window — station-switched recipe list + slot detail; nothing in the inventory pairs a selectable list with ingredient slots.** One `bg-panel border-edge-strong rounded-lg` window (`region` "Crafting window"): a wrapping segmented `RadioGroup` "Crafting station" with a "max N" star badge, a segmented CRAFT | UPGRADE `RadioGroup` (not `TabRow`: the hub owns the URL hash), then two columns at ≥1024px — a `SearchInput` + funnel over an inset `bg-surface border-edge-subtle` list, and the detail pane. The list is one tab stop (`useRovingList`: Up/Down/Home/End, Enter/Space); rows are ≥44px `aria-pressed` toggle buttons — affordable first, then short, each alphabetical; a short row is greyed (`text-dim`, desaturated icon, an aria-hidden "⊘" as the non-colour cue) with its shortfall in `aria-description`, and stays selectable; selected = `bg-success/15` + a 4px `border-success` band. Search spans every station of the mode (switcher shows no selection, rows gain a muted station suffix) and never writes a pick into the box. The detail: an accent `text-success` title, a meta line, a `Needs` / `Any one of` slot row (a star slot "<station>, level N", then one 40px-icon slot per ingredient with need + "you have N"; a short slot gets a dashed `border-warning` and its sentence as the accessible name; "no scan" without a chest scan), a `<details>` "Full breakdown" hosting `RecipeTree`, and a footer (UPGRADE: "Upgrade to quality" `Select`; Amount `Input`; full-width primary "Add to list"). Below 1024px a row tap opens the detail in a `BottomSheet` (§4.4; sticky footer, breakdown collapsed, a successful add closes it). On desktop a selection replaces the idle plan view; the pane's ghost `Button` "Back to your list" or Escape on the list/pane clears it and refocuses the list (the search box when nothing is listed). Slots read "checking…" while stock loads, "unavailable" on a stock error and "no scan" with none, never a count. Tokens only. | A game's in-game crafting screen; reuse `IngredientSlots` for any have/need ingredient row and `useRovingList` for any single-tab-stop button list |
| Inventory grid with EAQS bands (`character/inventory-section.tsx` + `inventory-grid.helpers.ts`) | `plugins/valheim/` (ROK-1836) | **New pattern: a fixed-geometry item grid with labelled row bands** — no existing grid keeps 44px cells on a phone. `role="grid"` of `width × height` cells placed by each stack's `x,y` (`inventoryRows`; an unknown prefab still occupies its cell), scrolling sideways in an `overflow-x-auto` wrapper (phone swipe hint `text-xs text-dim sm:hidden`) rather than shrinking cells. EAQS/extended rows start a band only where the purpose changes — `Equipment`, `Quick slots`, `Extra` (`extended` and `other` share `Extra`); the band is a `text-[11px] font-semibold uppercase tracking-wider text-dim` label followed by a `bg-edge` hairline. Usage is body text — "n of m slots used" — never in the section `h2`. |
| Character section slots (`character/character-section-slots.ts`, `character-sections.tsx`) | `plugins/valheim/` (ROK-1836) | The Valheim character page's body: an ordered list of sections (Equipment — nine named slots, `data-slot`; Skills — level desc, ties by name, vanilla names / "Modded skill <id>", integer level + a `GuildMeter` for progress to the next level, plus (ROK-1882) a trend chip between name and level; Inventory; Trophies — "n trophies collected" + one `ItemTile` each). The shell owns each section's card chrome and `h2`; a section component receives `ValheimCharacterSectionProps` and renders only its body. Add a section by adding an entry, never by editing the shell. The skill trend chip is the shared **Valheim trend chip** (next row) bound to 0.1 and "sessions" (`character/skill-trend.tsx` + `skill-trend.helpers.ts` are thin wrappers). |
| `TrendChip` / `TrendDetail` (`trend/trend-chip.tsx`) + `trend.helpers.ts` — the **Valheim trend chip** | `plugins/valheim/` (ROK-1882, promoted by ROK-2014) | **New pattern: delta chip + day dots** (ROK-1882) — no trend primitive in the inventory. A `Button variant="bare"` pill in the S0 status tint (`rounded-full border-success/30 bg-success/10 text-success`; a net loss uses `danger`) reading the net change over the play days + one `aria-hidden` dot per play day, oldest → newest, 4–8px by gain (`bg-success`; no change / a loss is a 4px hollow `border-edge-strong` dot). Dot colour is per day, never the chip's net tone — a gain day stays a filled `bg-success` dot inside a danger chip. Native `title` = the per-day line for hover ("Oct 17 +20 · Oct 16 no change"); tap / Enter / Space toggles that line (`TrendDetail`, `aria-expanded` + `aria-controls`); the accessible name is the full sentence. Dates come from the `YYYY-MM-DD` string's parts, never `new Date()`. Each day rounds first and the chip sums the rounded days (U+2212 for a loss, thousands separators). No trend / `days: []` / a zero total → no chip and the row spaces exactly as before. A consumer passes a `TrendFormat` (`decimals`, singular `noun`) and its own spacing class. **Consumers:** Skills rows — "+4.1 over 3 sessions", 0.1, between name and level (Character section slots row); Materials item rows (ROK-2014, `materials/materials-trend-cell.tsx` + `materials-trend.helpers.ts`) — "+45 over 3 days", whole items; ≥1024px a non-sortable "Trend" column between Item and Total that appears only when a row in the table has a chip; below 1024px the chip sits on its own line under the row, indented to the name (`pl-13`), because the row is one toggle button. Under the Base filter the rows take that base's trend (`sharedTrendFor`, `personalFor`). Samples: `/dev/design-system` → "Pattern — Valheim trend chip" (`skill-trend-demo.tsx` + `materials-trend-demo.tsx`: the real `SkillList` and `MaterialsTotalsTable`). |
| `Bg3PartySlotTile` (`hub/bg3-party-slot.tsx`) + `Bg3ClaimControl` (`hub/bg3-claim-control.tsx`) | `plugins/bg3/` (ROK-1958) | **New pattern: BG3 party slot tile** — one game character with no portrait: race/class, level, origin, an XP `GuildMeter`, a claim footer. Copy it for any claimable character cell without art (§4.27). |
| `Bg3PartyCoverage` (`hub/bg3-party-coverage.tsx`) | `plugins/bg3/` (ROK-1958) | **New pattern: party coverage strip** — a row of read-only `StatusChip`s, `success` + ✓ covered / `neutral` gap, sr-only state. Use for any "does the group have X" checklist (§4.27). |
| `Bg3SessionRow` (`hub/bg3-session-row.tsx`) in a `border-l-2 border-edge` `<ol>` | `plugins/bg3/` (ROK-1958) | **New pattern: session timeline rail** — dated rows on a token rail, latest dot `bg-success`; the Session history card and the Campaign tab's History share it. `ActivityTimeline` stays for lineup/event activity (§4.27). |
| `hub-kind-chip.tsx` → `HubKindChip` + `hub-kind-label.ts` → `HUB_KIND_LABEL` (ROK-1875) | `components/layout/hub-nav/` | Labelling a hub's kind (Server / Community / Guild) on a nav row or directory card: a neutral `StatusChip` (`title` "<Kind> hub") — kind is a category, not a state; `size` passes through (`md` on the sheet's rows). Not a filter or a link. Its rows, `GuildRows` (`hub-entry-bits.tsx`), take `size`: `md` (default, the header Hubs menu — 44px, 24px icon, `text-sm`) or `lg` (the phone bottom "Your hubs" sheet — 64px, 40px icon, `text-base` name over `text-sm` meta, `md` chip, 20px chevron; the sheet caps at `88vh` with a `50 × --sheet-vh` floor) |
| `HubPollsSection` (`hub/events/hub-polls-section.tsx`) + `SchedulingHubPanel` (`lineups/cycle-4/SchedulingHubPanel.tsx`) + `CreatePollHubLine` (`scheduling/create-poll-hub-line.tsx`) (ROK-1893 P3) | `components/` | Hub-tagged scheduling polls, per the approved `HubPollsFrames` wireframe. **Events tab** (community hubs, lazy chunk; also WoW: Forever guild hubs through the Blizzard module's `eventsLead`, members + staff get New poll, ROK-2212): "Open polls" heading + `Button variant="secondary" size="sm"` New poll (live members) over a `divide-y divide-edge-subtle` `border-edge bg-surface` list; each row links the poll and ends in a neutral `StatusChip` Public / Link only. **Create modal** with `hubId`: the game search becomes one `text-sm text-secondary` line "Game: X · Tagged to <hub>". **Poll page:** a `text-xs text-muted` "Hub: <name>" line linking `/hubs/:id`; **New pattern: voter name pills with a Member mark** — `MemberAvatarGroup` shows avatars only and nothing in the inventory names people as pills; each voter is a non-interactive `rounded-full border border-edge bg-panel px-2 py-1 text-xs text-secondary` `<li>` and a live hub member gets a neutral `StatusChip` "Member" (`title` "<name> is a hub member"); a signed-in non-member gets a `border-edge bg-surface` card with Join hub (`useCommunityJoin`, then the poll refetches) (a `wow_guild` hub: no Join hub — "Claim your character in <hub> to join." with the shared `hubCopy(kind).joinAction` "Claim your character to join" `buttonClass secondary sm` link to the hub's claim flow `/hubs/<id>?claim=roster` (`claimRosterHref`, as on `hub-row-bits.tsx`); any other kind: no card, ROK-2212). **Site-wide polls banner:** hub polls are not on it — operator ruling 2026-10-23, a hub poll shows only on its hub until P2b routes it to the hub's channel; the API leaves them out of `/scheduling-polls/active`, so the banner has no hub chip. Tokens only | Showing that a poll belongs to a hub; reuse the pill list for any read-only "who" list that needs a per-person mark |
| `hub-row-bits.tsx` → `HubViewerAction`, `HubHiddenChip` (ROK-1883) | `components/hub/` | The per-row bits every hub list shares, so the `/hubs` directory card and the game page's Hubs card never drift. `HubViewerAction`: server and guild hubs → "View" (`buttonClass secondary sm` link, `aria-label` "View <name>"); a kind whose `hubCopy(kind).joinAction` is set (WoW guilds, ROK-2132) and a `not-member` viewer → that label as a `buttonClass secondary sm` link to `/hubs/<id>?claim=roster` ("Claim your character to join", "Claim to join" below `sm`); community hubs → `Button secondary sm` "Join <name>" / `StatusChip success` Joined or Leader / `StatusChip danger` Banned. `HubHiddenChip`: `StatusChip tone="warning"` "Hidden" (`title` "Hidden — only admins and operators can see this hub") when the entry carries `hidden: true` — the API sends that key to staff only, so it never renders for anyone else. Rendered: `/dev/design-system` → Primitives → "Hub row — viewer action + Hidden chip" (`web/src/dev/design-system/hub-row-bits-demo.tsx`) |
| `game-hubs-section.tsx` → `GameHubsSection` (+ `game-hub-row.tsx`, `game-hubs-proposals.tsx`; lazy via `game-hubs-section-lazy.tsx`) (ROK-1883) | `pages/game-detail/` | **The game page's one Hubs card** for every hub kind (it replaced the WoW "Guilds" slot card and the "Community hubs" card): `bg-surface border-edge rounded-lg p-4` `<section aria-labelledby="game-hubs-heading">`, rows = name link over "N members · blurb" (`text-xs text-muted`) · `HubKindChip` · `HubHiddenChip` · `HubViewerAction`; chips wrap under the name below 640px. Every hub the viewer is in, topped up to three with others, then "See all N hubs" → `/hubs?game=`. No hub id twice. Keeps "Your proposals" and "Start a community hub" (`Modal` ≥1024px / `BottomSheet` below). Don't add a per-plugin hub list to `game-detail:sections` |
| `hub-nav/hubs-circle.tsx` → `HubsCircle` (ROK-1875, operator ruling 2026-10-21) | `components/layout/hub-nav/` | **The one Hubs circle, phone and desktop.** A decorative (`aria-hidden`) `rounded-full bg-success text-white` circle around the solid `Squares2X2Icon`: `size="raised"` is the phone bar's 56px raised centre action (collar, shadow, press scale), `size="inline"` the header's 28px one. `active` adds the same `ring-success/40` ring on both. The host button/link owns the name and the focus ring. Never copy the class string — any new Hubs entry point uses this |
| `hubs-nav-menu.tsx` → `HubsNavItem` (ROK-1875) | `components/layout/hub-nav/` | The header's single Hubs item, from 768px. Its face (trigger and plain link alike) is `HubsCircle size="inline"` then "Hubs" (`hidden lg:inline`; the host carries `aria-label="Hubs"`) — 768–1023px shows the circle alone (+ the menu's chevron). No hubs / loading / error → a plain `navClass` link to `/hubs`; ≥1 hub → a §4.14 `role="menu"` ("Your hubs" heading, `GuildRows role="menuitem"`, then ROK-2152's "Popular hubs" — `popular-hubs-section.tsx` → `PopularHubsSection`, up to 5 hubs from the `/hubs` directory scope the viewer is not in, by member count, banned / staff-hidden dropped, hidden entirely when empty / loading / failed — separator, "Browse all hubs →"). ROK-2152 Q1: no hubs of their own but ≥1 popular hub once `/guilds/mine` settles → the menu with "Popular hubs" only (link → menu once data settles; back to the link only if a zero-hub viewer's popular read later fails or empties; `useHubsNavLists` decides for both shells). Lit on `/hubs` and every `/guilds/:id` page (`isHubsNavActive`). Phone uses the bottom bar's raised Hubs button (`BottomHubsButton`) instead; the More drawer lists no hubs (ROK-1890). **768–1023px the header row must fit** (it overflowed at 768 even before this menu): nav `gap-3 lg:gap-6`, the trigger trims to `md:px-1 lg:px-3`, Insights shows its icon with an `sr-only lg:not-sr-only` label, the user-menu name is hidden below `lg` (still the button's name) and from `lg` caps at `max-w-40` + `truncate` (full name in `title`; ROK-2030 — a 38-char seed name overflowed 1024px by 108px), and the brand name truncates (`min-w-0` + `truncate`) rather than wrapping. A new header item at md must fit that budget — `hubs-nav.smoke.spec.ts` checks 768×1024 and 812×375 |
| `hub-entry-bits.tsx` → `GuildRows`, `GuildRowIcon`, `GuildCrest` (ROK-1785/1870/1875) | `components/layout/hub-nav/` | A list of the viewer's hubs: 44px rows of icon · name over rank/realm meta · `HubKindChip` · chevron. Pass `role="menuitem"` when the list sits inside a `role="menu"`. The WoW plugin re-exports them |
| `hub-crest.tsx` → `HubCrest` (+ `hub-crest.helpers.ts`, `crest-emblems.ts` over `crest-emblem-art-a/b.ts`) (ROK-1814) | `components/hub/crest/` | **The one guild-crest renderer** — hero, nav rows (`GuildCrest`/`GuildRowIcon`), the character guild badge and the Players card all go through it. `crest` = the contract `GuildCrest` (`upload` → `<img>`, `urlSm` at `sm`/`md`, `urlLg` at `lg`/`hero`; `preset` → a curated game-icons.net emblem in `currentColor` on the palette background, the §2.2 crest exception); null, an unknown `source` (ROK-1170's future `blizzard`) or a failed image → `fallback`, else initials on `hero` and the shield in lists. Sizes `sm` 24 / `md` 40 / `lg` 48 / `hero` 64→80px; frame `border-edge-strong`. Always `aria-hidden` — the host names the hub. Never draw a crest or initials box by hand. The emblem art is lazy (`crest-emblems-lazy.ts` → `useCrestEmblemArt`): the palette box paints at once and the paths fill in from one cached chunk, so the always-loaded header never carries them — never import `crest-emblems.ts` statically outside the editor-only picker. Emblem credits: `docs/credits/game-icons.md`. Rendered: `/dev/design-system#crest` |
| `HubModule.heroBanner` slot (`plugins/hub-module.ts`, rendered by `HubFrame` in `components/hub/hub-page.tsx`) + WoW `WowGuildStateBanner` (`plugins/wow/hub/wow-guild-state-banner.tsx`) (ROK-1170) | `plugins/` + `components/hub/` | **New pattern: hub-module `heroBanner` slot** — no slot existed for a persistent hub-wide status banner under the hero (Overview widgets are user-placed; `heroNote` is a string). An optional `ComponentType<HubCtx>` rendered full width directly under `<HubHero>`, on every tab; the component decides whether to render, and an unset slot adds nothing between the hero and the tab row. WoW fills it with the §4.7 `DialogBanner tone="warning" role="status"` (persistent on load) when `guild.blizzardGuild.state === 'disbanded'`: "Blizzard no longer finds this guild — it may have been disbanded or renamed in game"; a `canEdit` viewer who also has a settings entry gets a `warning-soft` `sm` "Update the guild path" `Button`, which opens the hub settings sheet through `useHubSettings().openSettings` (at the top — there is no section deep link). **WoW hero pills** (`heroPills`, `plugins/wow/hub/wow-hero.tsx`), in order: realm · region fact, faction pill, **`WowFoundedPill`** — a neutral `Pill` "Founded Mar 2024" (month + year in the viewer's locale, full date in `title`, hidden when `blizzardGuild.foundedAt` is null), then the "Your role" chips. Tokens only. Sample: `/dev/design-system` → "Pattern — hub hero banner" (member + editor variants, Founded pill). | A hub-wide state every viewer must see on load (one banner at a time, §4.7) — never a per-tab banner or a hand-built tint |
| `crest-picker.tsx` → `CrestPicker` (+ `crest-picker-preset.tsx` → `CrestPresetSection`, `crest-picker-sources.tsx`, `crest-picker-draft.ts`, `crest-picker-copy.ts`, `use-guild-crest.ts`) (ROK-1814) | `components/hub/crest/` | The hub crest editor, opened from the hero's pencil (`HeroCrest`, editors only): `Modal` ≥1024px / `BottomSheet` below, a segmented `RadioGroup` for the source (Upload · Emblem · Gallery · None), Save commits the draft (an upload is staged until Save). Emblem tab = emblem grid + emblem/background colour `SwatchRadios` (fg ≠ bg — the clash message and a disabled Save) + a hero/menu `HubCrest` preview + the CC BY credit line. Reuse it for any hub crest edit; never build a second crest editor. Rendered: `/dev/design-system#crest-picker` (Emblem body on local state) |
| `crest-swatch-radios.tsx` → `SwatchRadios` (ROK-1814) | `components/hub/crest/` | A visual radio grid — a thin wrapper over `RadioGroup appearance="swatch"` (the `components/ui` primitive owns the markup). `SwatchRadios({ legend, name, options: { value, label, swatch }[], value, onChange, cellClassName, testId })`: native radios sharing one `name` in a `<fieldset role="radiogroup">` named by its `<legend>`, so Tab/arrow keys work as in `RadioGroup`; `testId` sits on a wrapping `<div>`; each option's `label` is its `aria-label` and `title`; the cell is a `border-edge` box whose checked state is the full-strength `border-success` ring (focus-visible adds a `ring-success`). Size the cell with `cellClassName` (≥36px; 44px for a grid of icons). Reuse it for any pick-one-of-N-pictures; text options stay `RadioGroup`. Rendered: `/dev/design-system#crest-picker` |
| `event-hub-label.tsx` → `EventHubLabel` + `event-hub-label.helpers.ts` → `hubSuffixText` (ROK-1893 P4, R23) | `components/calendar/` | **New pattern: hub suffix on event game lines** — nothing in the inventory stated an event's hub provenance on a calendar card, and a chip would break the Week minimal tier's height budget. An event tagged to a visible hub reads `<game> · <hub>` on its game line: Week compact/standard cards, Day cards and the phone agenda (`ScheduleView`) render `EventHubLabel` — plain text in the line's own size, `text-muted` (default) on page surfaces, `className="opacity-80"` over game art (those cards paint white text on the game colour, so a muted token would lose contrast in light families); the line gains `truncate`. The Week `minimal` tier carries it in `title`, the Month chip in `title` plus an `sr-only` span (an `aria-label` on a role-less div is ignored), both via `hubSuffixText`. `hub: null` (untagged, or a hidden/proposed hub — R28) renders nothing. The event page puts a `HubBadge` (`Link` → `/guilds/:id`, `<name> hub`) beside `GameBadge` in `EventBanner`, same `event-banner__game--link` class. Rendered: `/dev/design-system#calendar-hub`. |
| `CalendarOAuthErrorBanner.tsx` → `CalendarOAuthErrorBanner` (ROK-2022; moved out of `CalendarsPage`) | `components/features/calendar-sync/` | The §4.7 dismissible banner for a calendar OAuth `?error=<code>` return, on Profile → Integrations and the first-run wizard's Calendar step. Reuse it (`code`, `onDismiss`); do not copy it |
| `CompanionDevicesSection` (`companion-devices-section.tsx`) + `CompanionInstallBlock` (`companion-install-block.tsx`), flag + href in `lib/companion-install.ts` (ROK-2056) | `pages/profile/` | **The one "Raid Ledger Companion" card** on My Integrations (`#companion`, alias `#companion-devices`). **While `companionDownloadAvailable()` is false it stays the pre-release "Companion devices" card — the device list only, no install block, intro, Beta chip or "Your computers" (AC9, ruling Q5).** Once released: heading + neutral `StatusChip` Beta, then — not linked — the install block open (primary Download `<a>` via `buttonClass`, new tab, formats caption `text-xs text-dim`, numbered steps, the §4.7 neutral `bg-overlay/30 border-edge` unsigned-build callout) above "Your computers"; linked (any `active` device) — the device list, then a native `<details>` "Install on another computer". Every Companion entry point (/link, admin Setup rows with `rlCompanion`, hub prompt, empty-state lines) links here via `COMPANION_CARD_HREF` and never repeats the steps; every download affordance is gated on `companionDownloadAvailable()` |
| `HubCompanionPromptCell` (`hub-companion-prompt-cell.tsx`, eager) + `CompanionInstallPrompt` (`companion-install-prompt.tsx`, lazy) + registry `hub-companion-prompts.ts` (ROK-2056) | `components/hub/companion/` | **The hub Overview's "install the Companion" card** — the §4.24 prompt-card shape (`bg-panel border-edge rounded-xl`, full grid width `md:col-span-2 lg:col-span-3`), mounted first in Overview. Core owns it; a plugin only declares a need with `PluginHandle.registerHubCompanionPrompt({ requirementId, games?, kinds?, heading?, body? })` (a `rlCompanion` setup requirement). Gates, cheapest first: download flag → registered prompt for an active plugin / game / kind → member (not visitor) → not dismissed for THIS hub (onboarding key `companion-install`, per hub) → no active Companion device. Install → the card (`COMPANION_CARD_HREF`); Not now / × dismiss optimistically with a `role="alert"` rollback. Never build a second hub install prompt |
| `CompanionInstallLink` (`companion-install-link.tsx`) + `COMPANION_LINK_CLASS` (`lib/companion-install.ts`) (ROK-2056) | `components/common/` | One quiet `text-xs text-dim` line ("<lead> install the Companion.") pointing at the card, for a game surface's empty state or upload step (BG3 party empty, WoW gear readiness, BG3 upload sheet, LedgerLink paste step). Renders only while a download exists and the viewer has no active device; fetches the device list on mount, so mount it after the host's own gate. Never repeats the steps. `COMPANION_LINK_CLASS` (`text-success underline underline-offset-2`, the mockup's `a.link`) is the inline-link idiom for every Companion entry point (/link, admin Setup, card steps) |

### 3.3 Shared hooks

| Hook | Path | Use when |
|---|---|---|
| `use-body-scroll-lock.ts` → a ref-counted body scroll lock (ROK-1640, PR #1314) | `web/src/hooks/` | Any modal/sheet that locks background scroll; ref-counted so nested/stacked sheets don't unlock each other early. `Modal` and `BottomSheet` already use it |
| `use-dirty-close-guard.ts` → `useDirtyCloseGuard(isDirty, onClose)` (ROK-1640, shared by ROK-1655) | `web/src/hooks/` | Any overlay that edits data. Returns `{ requestClose, confirming, keep, discard, reset }`: pass it as `closeGuard` to `Modal` / `BottomSheet` and wire an explicit Cancel to `requestClose` (§4.4). A one-macrotask latch stops the Escape that closed the confirm from re-opening it. `Modal` / `BottomSheet` call `reset` (via `useResetGuardOnClose`) when they close by another route or unmount, so the next open never starts mid-confirm |
| `use-flavour.ts` → `useFlavour()` / `useIsCloudFlavour()` / `useSettledFlavour()` (ROK-1700) | `web/src/hooks/` | Hiding a NAS-only surface (Ollama, Co-Optimus, Demo Data) under the `cloud` runtime flavour. Missing flavour = `nas`. Use `useSettledFlavour()` (undefined until `/system/status` answers) before a fetch that 404s under cloud; wrap a NAS-only settings route in `NasOnlyRoute` and list its path in `NAS_ONLY_SETTINGS_PATHS` (`admin-nav-data.tsx`) |
| `use-now.ts` → `useNow(intervalMs = 60_000)` (ROK-1853) | `web/src/hooks/` | Relative-time labels that must keep ageing while a view stays mounted ("scanned 7 min ago"). `useNowTick` only ticks toward a future instant; use this for past timestamps. |
| `use-noindex.ts` → `useNoIndex()` (ROK-1813) | `web/src/hooks/` | A signed-out page reached from a shared link that must stay out of search engines (the public guild card `/p/guild/:slug`). Appends `<meta name="robots" content="noindex, nofollow">` on mount and removes exactly that tag on unmount, so the rest of the SPA stays indexable. Pair it with an `X-Robots-Tag: noindex, nofollow` header on the page's API read; the HTML header itself needs nginx (separate infra PR). |
| `useEscapeLayer` (existing) — a nested overlay (the Valheim item popover inside the chest Modal, `plugins/valheim/character/item-detail.tsx`) registers its own layer instead of a document keydown listener, so one Escape closes the topmost overlay only (ROK-1853). A `fixed` popover opened inside a `Modal` portals to `<body>`, not into the dialog — the frame's `overflow-hidden` plus its forwards-filled `modal-spring` transform clip a `fixed` child — and takes `Z_INDEX.MODAL_STACKED` plus a `useTabTrap` of its own (Codex r4). | — | Any overlay opened inside another overlay. |

**Server- or user-supplied URLs** go through `web/src/lib/safe-http-url.ts` before they become an `href` or a navigation: `safeHttpUrl(raw)` returns the url only when it is absolute `http:`/`https:` (else `undefined` → render no link, or the surface's own fallback), `isHttpUrl(raw)` is the boolean form. An allow-list, never a `javascript:` deny-list.

Toasts come from **`sonner`** — `<Toaster>` is mounted in `web/src/App.tsx:105`; call `toast.success(...)`
/ `toast.error(...)` from `sonner` directly.

---

## 4. Pattern rules

### 4.1 Filtering — the funnel standard (ROK-1659)

**DO** — one shape everywhere a list/grid is filtered, chosen by viewport:

- **Desktop (≥1024px, `DESKTOP_MQ`)** — a toolbar `FilterPanelTrigger` (funnel + active-filter badge)
  opens the inline `FilterPanel`, which owns "Filters" + "Clear all" and scrolls internally past its
  `max-h-[500px]` cap. Reference: `components/ui/filter-entry.tsx` (`FilterEntry` / `FilterEntryTrigger`,
  the standard pairing) and its adopters `pages/games/games-filter-panel.tsx`,
  `components/lineups/CommonGroundFilters.tsx`, `pages/calendar/CalendarFilterEntry.tsx`.
  `pages/players-page.tsx:84-90` wires the lower-level `FilterPanelTrigger` / `FilterPanel` pair directly
  instead of `FilterEntry` (not yet migrated to the shared entry point).
  Escape-to-close is built into `FilterPanel` itself (`useEscapeToClose` + `isEscapeForAnotherLayer` in
  `filter-panel.tsx`) — not a per-page affordance. It closes the desktop panel and, when focus was inside
  it, returns focus to the open funnel (`[data-testid="filter-panel-trigger"][aria-expanded="true"]`),
  because the collapsed panel is `inert`. A non-empty search field inside the panel keeps the first
  Escape (the browser clears it); the next one closes. "Clear all" unmounts itself at 0, so it hands focus
  to the panel's "Filters" title (desktop) or the sheet's Close button first (`ClearAllButton`). Every `FilterPanel` consumer gets this for free, including `players-page.tsx`.
  Below 1024px the same rule holds for the sheet: a closed `BottomSheet` is itself `inert` + `aria-hidden`
  (ROK-1875), and `FilterPanel` also wraps the sheet body in `inert` + `aria-hidden` while closed (children stay mounted, so
  body effects such as the ROK-1255 auto-seed still run). Tests that drive sheet controls open the FAB first.
- **Phone + tablet (<1024px)** — no toolbar trigger. A floating **Filters FAB** (56px round, `right-4`,
  `lg:hidden` — below 768px it sits above the bottom tab bar: `bottom: 72px` (`FAB_BOTTOM_ABOVE_TAB_BAR`)
  while it shows, `bottom: 16px` (`FAB_BOTTOM_NO_TAB_BAR`) once it hides on scroll. At 768–1023px there is
  no tab bar but the feedback button (`FeedbackWidget.tsx`, a `hidden md:block fixed bottom-6 right-6` wrapper
  round a 48px `Button iconOnly`) holds
  the corner, so the FAB stacks above it: `bottom: 84px` (`FAB_BOTTOM_ABOVE_FEEDBACK` = 24 + 48 + the 12px
  gap) and `md:right-5`, which puts both circles' centres 48px from the edge — computed by
  `useFilterFabBottom`, `components/ui/fab-position.ts`. It is portaled to `document.body`, so a sticky
  toolbar that hosts `FilterEntry` (Common Ground) cannot trap its z-index; a page's bottom padding clears
  the 140px stack at 768–1023px with `md:pb-40`; **FAB clearance (ROK-1889):** every `FilterFab` renders
  `[data-filter-fab]`, so `:root:has([data-filter-fab])` (`index.css`, pure CSS, no JS hook) turns
  `--filter-fab-clearance` (`index.css`, `0px` otherwise) into the FAB's top edge + 16px — `9rem` below 768px,
  `9.75rem` at 768–1023px. **Below 768px the app shell owns it (ROK-2156):** `Layout.tsx`'s `<main>` pads
  `pb-[max(calc(var(--bottom-nav-clearance)+1rem),var(--filter-fab-clearance))] md:pb-0`, so every page's last row
  scrolls above the tab bar AND a phone FAB — pages add no phone bottom padding of their own. At 768–1023px a page
  that hosts a `FilterEntry` (or tabs that may carry one) pads `md:pb-[max(<its own bottom>,var(--filter-fab-clearance))]`
  (or `md:pb-40`) — the hub page (`hub-page-error.tsx` `PAGE`) does, covering Valheim Materials and Planner; DON'T
  move the FAB instead) opens the same `FilterPanel` as a
  `BottomSheet`, which uses its own height cap instead. Neutral tone (`bg-surface border border-edge-strong
  shadow-lg`, funnel `text-foreground`) — it is a secondary trigger, not a page's primary action, so it
  does NOT take the `FAB` primitive's default emerald fill. `aria-label="Filters"`, `aria-describedby`
  naming the count, `aria-expanded`.
- **The badge counts ACTIVE filters, not results** — hidden at zero active filters, on both the desktop
  trigger and the FAB.
- **Stacking** (documented here; `/events` is the live case and out of scope for ROK-1659) — a page's
  create `FAB` and its Filters FAB share the right edge, 12px apart (`FAB_STACK_GAP_PX`,
  `fab-position.ts`): `72px`/`140px` while the tab bar shows, or `16px`/`84px` once it hides — the create
  FAB's own bottom offset plus the 56px FAB height and the 12px gap (`useFilterFabBottom(stackAboveCreate)`);
  the create FAB keeps the emerald fill, the Filters FAB stays neutral, and the page's bottom padding
  clears both (§3.1 `fab.tsx`).
- When a predicate drops NULL-data rows, disclose it in a hint line inside the panel rather than
  silently emptying the grid — `/games` shows `coop-filter-hint` under the Co-op group
  (`pages/games/games-filter-panel.tsx`) and `LibraryFilterHint` / `library-filter-hint` under the
  Players and Owners fields (defined in `pages/games/games-filter-fields.tsx`, mounted by
  `games-filter-panel.tsx`).

On the standard: `/games` (retired the `LfgFilterChip` / `LibraryFilterChips` / `DesktopGenrePills` chip
rows and the genre-only sheet — the Filters FAB opens the full panel instead), Common Ground (retired the
bespoke always-visible card — §6 divergence #1, resolved), Calendar (retired the desktop sidebar chip +
`CalendarGameFilterModal` — the "Filter by Game" FAB becomes the Filters FAB, now visible up to 1024px
instead of 768px).

**DON'T** — render filter controls inline on the page below 1024px with no FAB, leave a toolbar funnel
visible below 1024px alongside the FAB, or fall back to a chip row as a page's filter set (§4.3) — pick
the one trigger the viewport calls for.

**Light / Dark** — panel and sheet are tokens and follow the family; the count badge (`bg-success`) and
the Filters FAB's neutral surface (`bg-surface`/`border-edge-strong`) are tokens too (`design-system-tokens.md` §3).

### 4.2 Cards

**DO** — compose from `game-card-parts.tsx`: `CoverImage` → `GradientOverlay` → `CardTitle` → badges from
`game-badges.tsx`. Card surface is `bg-surface border border-edge rounded-lg`; hover raises to
`hover:bg-overlay` or a border change, via `transition-colors`.

**DON'T** hand-roll a cover + title + rating stack per feature. `card-surface-parity.test.tsx` exists
because surfaces drifted before: one shared component does not guarantee identical surfaces — check them
side by side.

**A clickable card that holds its own controls** (a name link, a Remove button) uses a **stretched
button** (TDB:1949): the card's action is `StretchedAction` (`components/ui/stretched-action.tsx`, §3.1) —
a native `<button type="button">` named by `label`, `absolute -inset-px rounded-lg` plus `FOCUS_RING` on
`ring-offset-2 ring-offset-surface`, so it covers the frame's 1px border too and its focus ring clears the frame's own ring — as the card's FIRST child inside a `relative` frame; the inner link /
button get `relative` so — later in DOM order — they paint and take clicks above it, no z-index. Never
hand-roll the overlay `<button>` (the form-primitives guard fails a raw one outside `components/ui`). Never make the frame a `role="button"` / `tabIndex` div around them — that
is axe `nested-interactive`. Adopter: `RosterSlot` (owns the button and passes `raiseControls` through
`RosterCard`, so `PlayerCard` raises its controls; `PlayerCard` itself has no card action). Titled, non-interactive
decoration (a badge, the character line) is raised too, so its `title` tooltip still shows on hover.
It also takes `cursor-default`, so the frame's `cursor-pointer` never promises a click it will not deliver.
Trade-off (accepted): a click landing exactly on a raised badge is a dead zone and does not fire the card action.
Decoration the adopter itself paints above the button (RosterSlot's overhanging position badge) forwards its
click to the action instead, so it keeps the pointer.
Rendered example: `/dev/design-system` → Overlays and containers → "Stretched-button card".

**Light / Dark** — the frame is tokens and flips; the artwork does not (`GradientOverlay` stays dark so
white titles stay legible over the *image*; anything on the art needs `.badge-overlay`). The lineup
`NominationCard` cover uses the same `GradientOverlay` under its white title (ROK-1472 — its old `from-surface`
fade went white on light, ~1.1:1). Detail:
`design-system-tokens.md` §3.

### 4.3 Chips and pills

**DO** — the chip geometry is fixed: `inline-flex items-center gap-2 px-3 py-1.5 min-h-[44px] rounded-full
text-sm font-medium transition-colors`, ON = `bg-amber-500/10 border border-amber-500/30 text-amber-300
hover:bg-amber-500/20`, OFF = `bg-panel border border-edge text-secondary hover:bg-overlay`. Rendered as
`<button type="button">` with `aria-pressed`. It is the shared primitive **`FilterChip`**
(`components/ui/filter-chip.tsx`, classes in `filter-chip-classes.ts`), promoted by ROK-1943; first
adopter: the Valheim Map pin filter (ROK-1943, the pin-type chips). ROK-1659 had retired the earlier
`/games` chip rows (`library-filter-chips.tsx`, `lfg-filter-chip.tsx`, both deleted); the
`/dev/design-system` gallery (`primitives-section.tsx`, `scheme-controls.tsx`'s Side-by-side toggle)
now mounts the real component. Its ON label is `text-amber-400`, not the older `text-amber-300` (§6.9).

**Neutral status pill (ROK-2319).** A read-only neutral state (Draft, Archived, bench) is the `StatusChip`
`neutral` recipe: `bg-panel border border-edge text-muted` (5.7:1 default-dark, 6.9:1 default-light). Render
`StatusChip tone="neutral"` where you can; a one-off pill that keeps its own geometry copies exactly those classes.
Never `bg-overlay text-muted` for small text: it is about 4.0:1 in the dark schemes, below AA.

**DON'T** hand-write the chip class strings — render `FilterChip` (or `filterChipClass(pressed)` for a
non-button that must match). For
navigation use `NavChip` / `NAV_CHIP_CLASS`, never a hand-written `<Link>` with a pill className. And
don't press a chip row into service as a page's filter set (ROK-1659) — chips are for toggles,
navigation and removable selections (below) only; filtering is §4.1's funnel standard.

**DO — removable selection chip (ROK-1654, promoted ROK-2027).** A chip that shows something already picked and
lets you remove it renders **`RemovableChip`** (`web/src/components/ui/removable-chip.tsx`). Three adopters: the
event form's selected dungeons/raids (`web/src/plugins/wow/slots/event-create-content-browser.tsx::SelectedChips`),
the hub Gallery's scoped-subject chip ("<Name>'s deaths", ROK-2027), and the poll member picker's "Selected" block
(`web/src/components/scheduling/member-picker-selected.tsx`, ROK-2256 — every selected member, including ones off the
picker's loaded page). It is a `<span>` pill, not a button:
`REMOVABLE_CHIP_CLASS` = `inline-flex items-center gap-2 pl-3 min-h-[44px] rounded-full bg-success/10 border
border-success/30 text-sm font-medium text-success`. The remove target sits flush at the right as a real
`Button variant="ghost" iconOnly aria-label={removeLabel}` (44px, `XMarkIcon` `aria-hidden`). Secondary text,
such as a level range, goes in `detail` (`text-xs text-muted`). The pill is not focusable and has no
`aria-pressed`. The named Remove button is its only control, so a screen reader hears "Remove Deadmines,
button" and tests query that name. It is neither the toggle chip above (it has no pressed state) nor a
`NavChip` (it goes nowhere). **DON'T** copy its class string — render the component. Rendered:
`/dev/design-system` → *Primitives* → "Removable chip".

**DO — read-only status pill (ROK-1748).** A non-interactive label that states a per-viewer fact on a
card header (the quest card's "Done", `web/src/plugins/wow/slots/quest-card.tsx::DonePill`) is a `<span>`:
`inline-flex shrink-0 items-center rounded-full border border-success/30 bg-success/10 px-1.5 text-[0.625rem]
font-semibold text-success` — the size of the neighbouring "Chain" badge, the colours of the removable chip.
It is not a 44px chip: it has no control, so it never takes the chip geometry. Render it only when the fact
is known (no viewer state → no pill, never a "Not done" pill).

**DO — per-step status marks on a chain (ROK-1748).** A sequence of steps where each is done or still needed
(`web/src/plugins/wow/slots/quest-prereq-chain.tsx`) prefixes each step with a glyph on an INNER span:
done → `text-success` ✓ + `sr-only` "done", needed → `text-warning` ○ + `sr-only` "needed". The token class
goes on the inner span because the unlayered `.quest-prereq__step` colour rule beats a Tailwind utility on the
same element. The chain row stays `flex-wrap` (no horizontal scroll at 375px). Summary lines pair with it
under the Quest Prep header (`quest-prep-needed-line.tsx`, counts in `quest-prep-todo.ts`, ROK-2169):
`text-sm text-warning` "Someone needs to grab X sharable quests" (only while X > 0) and "Each player needs to
complete Y quest chains" with the viewer's " · you still need N more steps" (warning) or a `text-success`
" · yours are done" on a `text-muted` line; no snapshot or an unknown step → no suffix. Nothing renders when
both counts are zero, never an "all done" line; an addon-sourced state adds the shared `formatAddonSourceLine` (`plugins/wow/lib/addon-source-line.ts`)
as `text-xs text-muted` under the chain. Without a state the chain renders exactly as before.
**ROK-2144 supersedes the per-chain source line:** the chain no longer dates itself.

**DO — panel-level "as of" lines (ROK-2144).** When every card in a panel would repeat the same viewer
date, date it once under the panel header instead (`web/src/plugins/wow/slots/quest-prep-asof-line.tsx`,
under the needed line): `text-xs text-muted` "Your progress: completed list via addon · 2 Nov 2026 · quest
log 9 Nov 2026" (collapses to "Your progress: via addon · 2 Nov 2026" when both fall on the same day), and
directly under it `text-xs text-dim` "Quest data via Blizzard · 9 Nov 2026" for app-wide data (one step
quieter: it is context, not the viewer's state). Both use `formatDatedLine` / `formatSourceLine`
(`plugins/wow/lib/addon-source-line.ts`) — never a second date formatter. Render nothing for an unknown date;
no staleness colour. Per-member dates (the coverage line) stay on the card. Tokens only.

**Light / Dark** — OFF flips cleanly; of ON's three amber classes only the fill (`:737`) and border
(`:781`) are remapped, so **the ON label is ≈1.4:1 — unreadable in all six light themes** (§6.9). Use
`text-amber-400` on a new ON label until that is fixed. The removable chip is tokens only, so it flips with `success` (`#10b981` →
`#065f46`); check both families in the gallery's side-by-side view.

**Row accent for a missing required item (ROK-2147).** A list row that needs the viewer's action (a Required addon reported Missing) takes `border-l-2 border-l-warning bg-warning/10 pl-2` next to a `warning` `Pill`. Tokens only, so it holds in every theme; use it only for a row the viewer must act on, never as decoration.

**DO — a label on a tinted/translucent fill sits on a `bg-surface/70` chip (ROK-2165).** Text drawn over a
`bg-x/NN` layer that itself sits over another coloured layer (a band over a slot block, a mark over a heat
fill) reads against the composite, which no single token controls, so it can fall below AA in one family even
when every token passes alone. Wrap the text in `inline-block max-w-full truncate rounded-sm bg-surface/70 px-1`
(keep its text token); the chip flips with the family. Measure the full stack in a guard test, as
`semantic-tokens.guard.test.ts` does for the own-calendar busy band (§4.16 NP-1). Adopters: the busy band label
(ROK-2165) and the Quest Prep card's reputation rewards (ROK-2161: `REPUTATION_CHIP` in `quest-card.tsx`,
`text-success` / `text-danger` over the `.quest-card` `--color-overlay` fill, `--color-faint` on hover; guard
rows on all fifteen schemes) and the group heatmap's "N free · N busy · N stale" count (ROK-2167: `COUNT_CHIP` in
`week/group-marks.classes.ts`, `bg-surface/80` — one step stronger because the heat fills reach 65% alpha —
shared by `GroupWeekCell` and `GroupDayView`; `heatmap-count-chip.guard.test.ts` composites `text-busy` and
the `text-foreground/80`/`/85` count over the chip over each hue's strongest `computeHeatmapBg` fill, both families).

**Roster member pill (ROK-2149).** The read-only roster-member page marks a guild roster member with no Raid
Ledger character with a `StatusChip tone="neutral"` "Roster member" (title "A guild roster member without a Raid Ledger
character") in the header, where an owned character shows its variant/main marks. Neutral, not `info`: it is a fact,
not a call to action — the claim CTA beside it is the action. Tokens only.

**LiveBadge as an external link (ROK-2410).** `LiveBadge` with an `href` prop is the link to a member's live
stream: an `<a target="_blank" rel="noopener noreferrer">` with a ↗ glyph after "LIVE" (`aria-hidden` SVG,
`currentColor`), a transparent 44×44 hit overlay (`HIT_OVERLAY_44`, `components/ui/icon-button-classes.ts`) so the
visible pill keeps its size, `FOCUS_RING`, and `label` as the accessible name —
"&lt;name&gt; is live on Twitch. Watch (opens in a new tab)". Without `href` it is the unchanged static span. Colours
are the pill's own `bg-fuchsia-500/20 border-fuchsia-500/30 text-fuchsia-400` (§2.2; index.css repaints
`text-fuchsia-400` for the light family) — no new token. The twitch plugin renders it through the `user:live-badge`
slot (context `{ userId, username, placement }`) on the profile header (inside the `h1`, after the name), the Players
cards (under the name) and roster rows (`PlayerCard showLive`, set by `RosterCard`, at the row end); it renders
nothing unless the viewer is signed in and the member is live — never a spinner. The profile's Twitch channel icon
takes the same three classes while live ("&lt;name&gt; on Twitch, live now (opens in a new tab)").
**Plugin wiring:** the badge is a slot (gone while the twitch plugin is off); the profile channel icons and the
Integrations "Streaming" card are NOT slots — the plugin registers them with `PluginHandle.registerProfileStreamLinks`
(host API `web/src/plugins/profile-stream-links.ts`, rendered by `profile-stream-links-slot.tsx`), and core renders
them whatever the plugin status (links are the member's own data); only the live tint inside the icons is gated.
**Never nest it in a card link:** the Players cards (`DesktopPlayerCard`, `MobilePlayerCard`) are a `relative` frame
whose name link carries `PLAYER_CARD_LINK` (`components/players/player-card-link.ts`: §4.2's `STRETCHED_LINK`
`::after` plus a focus ring drawn on the overlay), so the whole card still opens the profile; the badge comes later in
DOM order and is `relative` (from the hit overlay), so it paints and takes clicks above the stretched link. In a
`RosterSlot` it is raised above the `StretchedAction` the same way. New pattern: no compact external-link pill existed
(`NavChip` is internal and a full 44px chip). Rendered example: `/dev/design-system` → Overlays and containers →
"LiveBadge — static and external link".

### 4.4 Modal vs bottom sheet

**DO** — pick by viewport, not by taste: `useMediaQuery(DESKTOP_MQ)` (1024px, §4.18) →
`Modal` / inline at 1024px and up, `BottomSheet` below. `FilterPanel` splits at `DESKTOP_MQ` (1024)
internally; copy its `if (!isDesktop)` branch in `FilterPanel` (`filter-panel.tsx`) when you need the
same split elsewhere.

**DON'T** render a desktop `Modal` on mobile and rely on scrolling, or build a custom overlay — `Modal`
carries the focus trap and ARIA dialog semantics you would otherwise have to re-earn.

**A settings panel is this pair too, not a third shell** (ROK-1830 S4). The hub's "Guild settings"
(`components/hub/settings/settings-sheet.tsx`) holds the Discord channel row, Page editors and hub
visibility in a `Modal maxWidth="max-w-lg"` at ≥1024px and a `BottomSheet maxHeight="85vh"` below — the
same split `GuildDiscordPicker` and `AddonImportDialog` ship. Its rows are `SettingsSection` +
`SettingsSwitchRow` (`settings-rows.tsx`): a switch with no endpoint behind it renders **disabled with
the reason in its helper line**, never hidden. The approved prototype drew a 440px panel anchored to the
trigger; that shell exists nowhere in §3.1, so it was not built — the anchored-popover idiom stays the
§4.14 action list. **Don't stack two dialogs** to reach a nested picker: the sheet closes and the picker
opens in its place (`useHubSettingsState`, `hub-page.tsx`), because nothing in the sheet is in flight.

**Sheet layout rules** (ROK-1640 / ROK-1641):

- **Size against the visible viewport.** Sheet heights are `dvh` with a `vh` fallback — `BottomSheet` converts
  a `vh` `maxHeight` for you. Raw `vh` on iOS/iPadOS Safari excludes the toolbars, so a bottom-anchored
  sheet opened with its last rows (the ⋯ menu's Rally / Lock) under the browser bar.
- **An action footer is a pinned flex footer OUTSIDE the scroll body** — pass it as `BottomSheet footer` /
  `Modal footer` (ROK-1655), which render a `shrink-0` sibling after the scrolling body — `Modal`'s is
  `flex-1 min-h-0`; `BottomSheet`'s is content-sized (`min-h-0 overflow-y-auto`) and shrinks and scrolls
  only once the sheet reaches its `maxHeight` cap (the game-time drawer's `phone-week-check-footer.tsx` `StepFooter` is the hand-built original). Never
  `sticky` inside the scroll body: that is what hid the game-time drawer's Save on an iPad.
- **A sheet that edits data guards its close** — see *Dirty-close* below.
- `web/index.html` has no `viewport-fit=cover`, so `env(safe-area-inset-bottom)` resolves to 0 and the
  sheets' safe-area padding is inert for now — keep it (it activates if the meta tag is ever added), but do
  not rely on it to clear a home indicator.

**Modal footer and body (ROK-1655):**

- **`Modal` is a `max-h-[90dvh]` flex column** — `shrink-0` header, `flex-1 min-h-0` body, optional
  `footer`. Put the dialog's actions in `footer`: a `shrink-0` bar (`border-t border-edge`, right-aligned,
  wraps) below the scrolling body, so Save stays on screen however long the form grows. Never a `sticky`
  row inside the body. A `Modal` / `BottomSheet` pair (`RescheduleModal`) passes the same actions to both:
  both overlays draw the one bar (`OVERLAY_FOOTER_CLASS`, `web/src/components/ui/overlay-footer.ts`), so
  pass the bare buttons — never wrap them in your own `flex justify-end` row.
- **The `bodyClassName` contract:** the structural `flex-1 min-h-0` is ALWAYS applied; `bodyClassName`
  replaces only the skin (default `p-4 overflow-y-auto`). An overrider that drops `overflow-y-auto` owns
  its own scroller — give the child that scrolls `h-full overflow-y-auto`, or it clips at the 90dvh cap.
  The three overriders on main (`GameTimeWidget`, `RescheduleModal`, `GameTimeRefreshModal`) keep their
  behaviour under this contract.

**Dirty-close (ROK-1655) — an overlay that edits data guards its close:**

- **The consumer owns the guard:** `const guard = useDirtyCloseGuard(isDirty, onClose)`
  (`web/src/hooks/use-dirty-close-guard.ts`), then `<Modal closeGuard={guard}>` /
  `<BottomSheet closeGuard={guard}>`. The overlay shows "Discard your changes?" (`DiscardChangesConfirm`;
  `discardMessage` says what is unsaved) while `guard.confirming`. When the close loses something that is
  not an edit, `Modal`'s `discardCopy` renames the title and buttons (TDB:1928's password view: "Leave
  without copying the password?" / Stay / Leave); never reword the defaults for one caller.
- **Guarded:** Escape, the backdrop, the header ×, and a sheet's swipe-down — they call
  `guard.requestClose`. An explicit **Cancel** is guarded too: wire it to `guard.requestClose`, not
  `onClose`.
- **Unguarded:** Save and submit close on purpose (`onClose`), as does the confirm's own Discard. A clean
  overlay closes at once on every path — no confirm.
- **Browser back is out of scope** (forms plan ruling 4): no `popstate` handling.
- Rendered: `/dev/design-system` → *Overlays* → the form Modal and form sheet demos.

**Light / Dark** — the body and the footer bar (`border-edge`) are tokens; the scrim is a raw black alpha
with no light override, so it dims identically in both. Do not invent a third — the two that exist already
disagree (§6.11).

### 4.5 Empty states

**DO** — centred, quiet, one sentence that says what to do next: `<div className="text-center py-12"><p
className="text-muted text-sm">No nominations yet. Be the first to nominate a game!</p></div>`
(`LineupEmptyState.tsx`); inside a modal, `ModalEmptyState`. **DON'T** render a full-bleed illustration, a
bordered card, or a bare "No results" with no next step.
A missing page or entity is the same shape through `NotFoundState` (§3.2), with a way out (ROK-2319).
A **failed** load is not empty: render `QueryErrorState` (§3.2) with a Try again, never the empty state (ROK-2342).

### 4.6 Loading

**DO** — `LoadingSpinner` for route-level `Suspense`; inside a component keep the frame and grey the
content instead of swapping in a spinner; `return null` while a gate query resolves (what the dev
wireframe routes do). **DON'T** flash a spinner for a sub-second query, or unmount the page header while
the body loads (layout jump on mobile).

### 4.7 Banners

**DO** — one banner at a time, and prefer the shared through-line: `JourneyHero`
(`components/shared/journey-hero/JourneyHero.tsx`) is the "NEXT: …" affordance. App-level banners
(`ConnectivityBanner`, `DiscordJoinBanner`) live in the layout and are dismissible where they are not
blocking. Tint = `bg-<hue>-500/10 border border-<hue>-500/30`.

- **Status banners use the tokens**: `bg-success/10 border-success/30 text-success`, the same for `warning` and
  `danger` (`TestResultBanner` in `components/admin/admin-form-helpers.tsx`; ROK-1652 ruling 9 maps red →
  `danger`, emerald → `success`, amber → `warning` 1:1).
  `ReschedulingBanner` (`pages/event-detail/ReschedulingBanner.tsx`, ROK-2465) is a `warning` `role="status"`
  adopter with one primary button-styled `<Link>` (full width below `sm`); it takes the cancelled banner's slot, never
  beside it, and pairs with a struck-through time + `StatusChip tone="warning"` "Rescheduling" in `EventBanner`.
- **Instruction callouts are the neutral panel**: `bg-overlay/30 border border-edge rounded-lg p-4`, with
  `text-foreground` headings and `text-secondary` body. Set-up steps are not a status, so they take no hue.
  The admin integration forms use it (IGDB, ITAD, Steam, Co-Optimus, Discord Bot/OAuth, Blizzard; ROK-1652
  ruling 9). A provider's brand appears only as a logo tile (`admin-settings-integration-cards.tsx`'s
  `bg-[#148EFF]`), never as a callout fill.
  The lineup Steam nudge (`SteamNudgeBanner`, ROK-2319) is a one-line adopter (`px-4 py-2`) with an inventory
  `Button size="sm"` CTA and a ghost `iconOnly` × (44px on phones). **Never use Tailwind `dark:`** — it follows the
  OS `prefers-color-scheme`, not the app scheme (`index.css` declares no `@custom-variant dark`).
- **Login "Try another way" (ROK-2370, replaced ROK-2291's phone hint)**: the login card's workarounds sit behind
  a quiet ghost `Button size="sm"` "Sign in not working? Try another way" (`pages/login/SignInAnotherWay.tsx`,
  `aria-expanded`), opening a `border-t border-edge` block with an ordered list of sections, one open at a time
  (Discord-app code, then username/password). The code panel (`SigninCodePanel`) shows the code in a `font-mono`
  `bg-panel border-edge` tile with a labelled `CopyButton`, and the `/login code:` instruction in this neutral
  callout (`p-3`). At 320–375px the code (`text-xl`, `sm:text-2xl`), "Copy code" and the `/login code:` command
  are each `whitespace-nowrap`; the tile is `flex-wrap`, so "Copy code" drops under the code rather than the code
  breaking at its hyphen. Top-level providers never go inside the disclosure.
- **Claim your character (ROK-2153)** is the core adopter on hubs: `HubClaimPrompt`
  (`components/hub/claim/`) is a neutral instruction callout `<section aria-label="Claim your character">`
  with an `h2` (`text-base font-semibold text-foreground`), a `text-secondary` body (a shorter one below
  768px), inventory `Button`s and a ghost `iconOnly` × pinned top-right through a positioned wrapper. With a
  server `suggested` match it leads with the candidate (avatar or initial disc, name, `text-muted` subtitle)
  and a one-click primary "Claim <Name>" plus secondary "Not me? Pick another"; otherwise one primary "Pick
  my character". The list opens in `Modal max-w-lg` at ≥1024px, `BottomSheet maxHeight="85vh"` below (§4.4).
  A failed claim is a `warning` (stale list: taken, gone, already claimed; the status refetches) or `danger`
  status banner inline, never a toast.
  **Priority on the hub Overview:** while the claim prompt shows, the Companion install prompt is not rendered
  (claiming is the earlier step); once claimed or dismissed, the Companion prompt shows as before
  (`OverviewPrompts` in `hub-overview.tsx`, the claim cell reports `onShowingChange`).
  **Adopters:** Valheim server hubs (S4; one-click suggested match); BG3 community hubs (S6,
  `plugins/bg3/hub/bg3-hub-claim-provider.ts`: the active campaign's party slots, list only, BG3 heading
  "Playing in this campaign?", `scopedDismissal` so a dismissal holds for that campaign only — a new active
  campaign asks again). WoW registers with `overviewPrompt: false` (claiming is the join gate).

- **Hub-wide status under the hero (ROK-1170)** goes through the hub module's `heroBanner` slot (§3.2), e.g. the
  WoW disbanded-guild `warning` banner — not an Overview widget, which a user can move or hide.

**DON'T** stack per-phase banners. `/dev/wireframes/simplify` §U1 documents exactly this failure ("Same
job · 4 different shapes") as the thing Cycle 4 removes.

**Light / Dark** — the `-500/10` + `-500/30` pair is remapped for light, but only for `red`, `amber`,
`emerald`, `green`, `yellow`, `indigo`, `cyan` (fills `:732-760`, borders `:776-791`) — a `blue` banner gets none and a `purple` one only its `/30` border, which
is why instruction callouts use the neutral `bg-overlay/30 border-edge` panel rather than a blue or purple
tint. The token banners and the neutral panel flip with the theme. Keep body copy in `text-foreground` /
`text-secondary`.

### 4.8 Toasts

**DO** — `sonner`'s `toast.success` / `toast.error` for the result of an action the user took;
`CopyButton`'s `copyWithToast` is the reference. `toast.info` only for the system version-skew notice below. **DON'T** toast what the UI already shows, or use a toast
for an error the user must act on — that needs inline text beside the control.

**One system toast (ROK-2116):** when an open tab's bundle is older than the API (a response carries
fields the bundle's schemas don't know), `lib/api/schema-skew.ts` shows `toast.info` "A new version of
Raid Ledger is available." with a "Reload" action, once per page load (fixed toast id, no auto-dismiss).
Reuse it for any "your bundle is stale" signal rather than adding a banner.

### 4.9 Page header and back navigation

**DO** — `pages/events/EventsPageHeader.tsx` is the reference shape: `mb-8 flex flex-col sm:flex-row
sm:items-center sm:justify-between gap-4` wrapper, an `<h1 className="text-3xl font-bold text-foreground
mb-2">`, a `text-muted` subtitle, and the page's actions in the right-hand slot of the same row (they
stack on mobile). Mobile back/tab affordances come from `mobile-page-toolbar.tsx`. The lighter `border-b
border-edge pb-3 mb-6` + `text-xl font-semibold` variant that dev/wireframe pages use is the *section*
header shape (§4.10), not the page header.

**DON'T** put a bespoke back arrow on each page — mobile back lives in the toolbar, and desktop navigates
via `Header` / breadcrumb links.

**Exception — phone sub-page back crumb (ROK-1596).** A settings sub-page that exists only below 1024px
and is reached from a row on its parent (K5 "Send my events", `/profile/integrations/calendars/send/:id`, opened
from the Calendars section's "Add events I sign up for" row on My Integrations) carries ONE back crumb to that parent, because the approved
design draws it and the toolbar's back has no parent-row context: a `<Link>` with `ChevronLeftIcon` (h-5 w-5)
+ the parent's name, `-ml-2 inline-flex min-h-[44px] items-center gap-1 px-2 text-sm text-muted
hover:text-foreground` (`components/features/calendar-sync/SendEventsPage.tsx::BackCrumb`). Not for
top-level pages, and not on desktop, where the same settings render inline on the parent.

### 4.10 Section titles

**DO** — `<h2 className="text-lg font-semibold text-foreground">` with an optional `text-sm
text-secondary` description, separated by `border-b border-edge pb-2 mb-4`. See
`web/src/dev/design-system/design-system-bits.tsx:8-24::Section`.

**DON'T** use `font-display` (Cinzel) for functional section headings — it is for brand/hero moments and
the quest-log theme.

### 4.11 Forms, sliders, checkboxes

**DO** — build forms from the primitives: `Field` around every control, `Input` for text, `Button` for
every action (§3.1). The frame they share lives in `components/ui/form-classes.ts`: `w-full min-h-[44px]
bg-panel border border-edge rounded-lg px-3 py-2 text-base lg:text-sm text-foreground placeholder:text-dim`,
a `focus-visible:ring-2 focus-visible:ring-success/80` ring, `disabled:opacity-50
disabled:cursor-not-allowed`, and `aria-[invalid=true]:border-danger`.

- **A `contenteditable` field rings its frame, not itself** (ROK-1868): the editor's frame `div` carries
  `FIELD_FRAME_BASE` + `FOCUS_WITHIN_RING` and the editable child is `outline-none` — allowed only because the
  frame ring replaces the global outline. Quest-log's parchment card rule (`[class*="bg-panel"]`) excludes
  `[data-md-editor]` alongside `input, select, textarea` (inside `:where()`, no specificity), so the frame keeps
  the edge/danger border; `light-fill.guard.test.ts` pins it.
- **Radius is `rounded-lg`** — the same as buttons and §2.5 (operator ruling, ROK-1646; the old `rounded-md`
  field recipe is retired).
- **Focus ring is the `success` token at /80**, `focus-visible` only. /80 is the lowest alpha that clears
  WCAG 1.4.11's 3:1 on `bg-panel` in both families (4.20:1 dark, 3.51:1 light; /50 measured 2.48:1 and
  2.09:1). Buttons add `ring-offset-2 ring-offset-surface`. The global `*:focus-visible` outline in `index.css`
  (for anything without its own ring) is `var(--color-success)` too — never a hex.
- **quest-log restyles controls with its own rules**, not the card rule. Every control carries `bg-panel`,
  and quest-log's `[class*="bg-panel"]` card rule forces a parchment border with `!important`, so that rule
  excludes `input`, `select` and `textarea` (inside `:where()`, adding no specificity). Controls take
  quest-log's input rules instead: parchment fill, `border-edge`, a `--ql-gold` border on focus, and the
  danger border while `aria-invalid`. `web/src/styles/light-fill.guard.test.ts` fails if any quest-log
  `!important` border rule reaches a control again (TDB:1888).
- **`text-base` below `lg`** (16px stops iOS Safari zooming on focus), `lg:text-sm` above — the §4.18 split,
  not `sm:`/`md:`. Every control is 44px below `lg`; the only compact size (`fieldSize="sm"`, `size="sm"`)
  applies from `lg` up.
- **Errors are inline** under the field (`Field error=…` → `role="alert" text-danger`, linked by
  `aria-describedby`), never toast-only; a toast is for the result of an action (§4.8).
- **`fieldSize`, not `size`**, on `Input` and `Textarea` — the native `size` attribute is a number.
- **Loading buttons stay focusable**: `Button loading` is `aria-disabled`, not `disabled`, and ignores clicks —
  never hand-roll `disabled={saving}` on top of it.
- **One save at a time across rows**: when a list lets several rows open an editor but the page runs one
  mutation, the saving row's submit is `Button loading`, and every sibling row's submit (plus any other
  action firing that mutation, such as a repair button) is native `disabled` until it settles. The list
  computes the two as mutually exclusive, so the cross-row lock and `loading` never land on one button; this
  `disabled` locks a *different* row and is not `disabled={saving}` on the saving one. Validation-disabled
  may still coincide with a row's own `loading`. Reference: `components/admin/ChannelBindingList.tsx`
  (`isSaving` / `saveLocked` per row, TDB:1970).
- **Key → value row list editor** (whole-list edit, one Save — ROK-1739): one row per entry composed of
  §3.1 primitives only — each control in a `Field hideLabel` named per row ("Realm name, row 2"), the
  row's inline error on its key field, and a 44px ghost `iconOnly` remove `Button` named "Remove <key>"
  (`XMarkIcon aria-hidden`). From `lg` the rows are one grid row each under an `aria-hidden` `text-xs
  text-muted` column header sharing the rows' grid template; below `lg` (§4.18) the same DOM order wraps
  onto two lines (key select + key text field, then value select + remove) — no `<table>`, and no `order-*`
  reshuffle, so the focus order matches the visual order at every width (WCAG 2.4.3). Under the list: "Add <thing>"
  `secondary` and `Save` `primary` (`disabled` while unchanged, `loading` while pending); an empty list shows
  the §4.5 quiet sentence. Validate the whole list with the contract schema on Save and keep re-validating
  live after the first attempt. Reference: `plugins/wow/components/forever-realm-rulesets-form.tsx` +
  `forever-realm-ruleset-row.tsx`.
- **A floating `Button` is positioned by a wrapper `<div>`**, never through its `className`: there is no
  tailwind-merge, so `hidden`/`md:flex`/`rounded-full` on the button fight its own `inline-flex`/`rounded-lg`.
  The wrapper owns `fixed`, the breakpoint display and the shape (`[&>button]:rounded-full [&>button]:p-0`,
  which out-rank single-class utilities) — `FeedbackWidget.tsx`'s FAB (ROK-1651). Button has no FAB mode.
- **`RadioGroup` validates like a field**: `error` / `invalid` put `aria-invalid` on the radiogroup and the
  inline alert under it.
- **`Select`** stays native (`appearance-none` + chevron); `placeholder` is an empty-value first option.
  **`Textarea`** counters come from `showCount` + `maxLength` — don't hand-roll one (ReasonField and
  FeedbackDialog both use `showCount`).
- **Checkboxes and radios are native**, `w-5 h-5 accent-success`, inside a `<label>` so the text is part of the
  44px target (`Checkbox`, `RadioGroup` list). A pill/segmented toggle is `RadioGroup appearance="segmented"` —
  real radios, so it has `radiogroup` semantics and arrow keys; never a row of buttons with no state. Its ON
  segment is marked by a full-strength `border-success` as well as the `bg-overlay` fill — the fill alone is
  invisible on the light track (ROK-1688); don't restyle ON per call site or drop the alpha. Its track
  wraps rather than overflowing a narrow card (six duration segments at 375px take two rows) — never give it
  `flex-nowrap` or a fixed width. Segments never shrink below their longest word, so when a wrapped row would
  read badly, switch to `appearance="list"` below `sm` with `useMediaQuery('(min-width: 640px)')` (FeedbackDialog's
  four categories need ~327px against ~287px) rather than a sideways-scrolling row.
  Segments stretch to equal widths by default (`flex-1`); for content-width chips that wrap (the ROK-1899
  station switcher, one icon + name per station) style the group from outside with `[&_label]:flex-none`, and
  for a floor width add `[&_label]:min-w-[120px]` (its CRAFT/UPGRADE switch) — never fork the primitive.
- **Radio cards are the list `RadioGroup` in a grid, not a new control** (ROK-1595 K4 read mode, NP-2). When a
  2–4 option choice needs room for a sentence each on desktop, keep `appearance="list"` and style the group
  from outside: `[&>div]:grid [&>div]:grid-cols-3 [&>div]:gap-3`, each option a card via
  `[&_label]:rounded-lg [&_label]:border [&_label]:border-edge [&_label]:bg-panel [&_label]:px-3`, and the
  chosen card marked `[&_label:has(:checked)]:border-success` (the same full-strength ON edge as the segmented
  toggle). The native radio stays visible, so the card is never the only state cue. To show "none chosen"
  (e.g. reading turned off), widen the value type with a sentinel that has no option (`'off'`). Reference:
  `CalendarReadRules.tsx` `DesktopCards`, classes in `calendar-sync/radio-cards.classes.ts` (`RADIO_CARDS`);
  `SendEventsSettings` uses the same grid without the card edges. Rendered: `/dev/design-system` → *Pattern —
  own-calendar busy band and radio cards*.
- **Sliders are `Slider`**: `appearance-none` with a painted `bg-edge` track, `success` fill and 20px thumb in a
  44px hit area, a `font-medium` label left and a `font-mono` readout right (`aria-live="off"`);
  `formatValue` doubles as `aria-valuetext`.
- **Search boxes are `SearchInput`**: always named (`label` or a `Field` with `hideLabel`), one 44px "Clear
  search" button, `onSearch` for the debounced query — don't hand-roll a magnifier + `setTimeout`.
- **A `Combobox` gets its visible label from a `Field`** — its `label` prop is an `aria-label` only (ROK-2095). Picking a member is `MemberCombobox`, never a fresh `Combobox` over `/users`.
- **Type-to-pick is `Combobox`** — never a bare `<ul>` of results under an input (the old game-search pickers
  had no `role="combobox"` and no keyboard path). The popup is `bg-surface border border-edge rounded-lg
  shadow-xl`, the active row `bg-overlay`, rows 44px below `lg`; async lookups pass `loading` / `emptyText` /
  `errorText` (a status row, announced by one persistent `role="status"` region) instead of rendering their own
  spinner. Inside a Modal or BottomSheet the popup portals into the dialog and the first Esc closes only the popup.
- **A popup portalled into a dialog is placed within the dialog, not the viewport** — `useAnchoredPopup` flips/clamps
  against the portal container's rect (any non-`<body>` container) and returns a `maxHeight` (the roomier side of
  the anchor) that the popup applies, so a long listbox in a short Modal scrolls instead of being clipped by the
  dialog's `overflow-hidden`. The popup clamps to its dialog; a dialog whose main job is picking from a long list
  (Transfer leader) gives its body enough height (`min-h-*`) to show ~6 rows, others (Create hub) do not.
- **Passwords and secrets are `PasswordInput`** (ROK-1655, forms plan ruling 2): inside a `Field`, with
  `label` naming the toggle ("Show Password" / "Hide Password"). Several fields revealed together → one
  "Show passwords" `Checkbox` driving each field's controlled `revealed`. Never `Input type="password"`
  plus a hand-rolled eye button.
- **Admin integration forms** (IGDB, ITAD, Steam, Co-Optimus, Discord Bot/OAuth, Blizzard, AI providers;
  ROK-1652) use the thin adapters in `components/admin/admin-form-helpers.tsx`. Secrets go through
  `PasswordInput`, which wraps the ui `PasswordInput` at `fieldSize="lg"` and names its toggle "Show API key" /
  "Show password". Copyable values (Redirect URI, callback URLs) use `CopyableInput`: a `readOnly` `Input` with
  a trailing ghost icon `Button` named "Copy <label>". Enter and a click on the field also copy. The action row is
  ONE shared component, `components/admin/integration-form-actions.tsx` → `IntegrationFormActions` (`isPending`,
  `showTest`, `showClear`, `onTest`, `onClear`; the copy lives in it): Save `primary` (`lg`), Test `secondary`, and
  Clear `destructive-soft`, all with `loading`. Below `lg` Save is a full-width row (`w-full`) with Test and Clear
  under it, each label `whitespace-nowrap` so nothing wraps at 375px; from `lg` Save is `flex-1` beside them. Never
  hand-roll the triad per form (Co-Optimus keeps its own row and shorter labels, laid out the same way: full-width Save below `lg`). Secondary actions use `secondary`, not a brand or ring hue (ruling 10): Sync Now (IGDB),
  Test Permissions (Discord Bot) and Set as Active (AI providers). No per-integration `ringColor` or `*_RING`
  constant remains.
- **Write-only secrets with a saved state** (Calendar Sync client secrets, ROK-1591; the row is
  `components/admin/saved-secret-status.tsx` → `SavedSecretStatus`, used by `CalendarSyncForm.tsx` and the
  Pelican panel's client API key, `plugins/pelican/slots/pelican-connection-form.tsx`, ROK-121 — whose read
  shape carries only `apiKeySet`, never the key):
  the `PasswordInput` is never prefilled. Under it, a saved secret shows a `Saved` chip (the §4.21 success
  tone, tokens only: `rounded-full border border-success/30 bg-success/10 text-success text-xs`) and a ghost
  `sm` "Remove saved secret" `Button`; pressing it swaps the row to a `text-warning` "will be removed when you
  save" line with Undo. An empty box is omitted from the PUT; only an explicit removal sends `''`. Use this
  when a form holds several secrets and a whole-form Clear would be too blunt. A form's enable `Switch` is part
  of the same draft and goes out in the same single PUT on Save (as the Discord Bot form's Enable toggle does),
  with a `text-warning` "Not saved yet" line while it differs from the stored value — never a second mutation
  of its own. While that save is pending the controls sit in a `<fieldset disabled className="min-w-0">` and the
  action row stays outside it, so Save is still `Button loading`. Rendered: `/dev/design-system` → *Forms* →
  "Write-only secret" (`forms-section.tsx`).
- **File uploads are `FilePicker`** (ruling 1): the trigger is a `Button` named by `children`; the native
  input stays hidden in the DOM (tests drive it with `userEvent.upload`). A drop zone reuses the picker's
  ref to open the same dialog instead of rendering a second `<input type="file">`. A raw file input gets
  no guard exemption.
- **Colours are `ColorInput`** (ruling 1): well + mono hex inside a `Field`. The value is caller data (a
  saved user colour), never a theme colour; presets and Reset set `value` and the draft follows. (No
  production caller today — the community accent it served was removed, TDB:991.)
- **Discord and Steam buttons are `Button variant="discord"` / `variant="steam"`** (ROK-2346): the fixed
  `--color-brand-*` tokens (`design-system-tokens.md` → "Fixed brand tokens"; never remapped by a
  scheme) with a raw white label on every scheme. A real `<a>` (the onboarding "Join Server" invite)
  takes `buttonClass({ variant: 'discord', … })`. Non-button brand surfaces (logo tiles, the join
  banner, a Discord icon) use `bg-brand-*` / `text-brand-*`. Never write `bg-[#5865F2]` or pass a
  known brand hex to `brandColor`; `brand-tokens.guard.test.ts` fails on the raw hex (or its `rgb()`
  channels) and on `text-foreground` on a `bg-brand-*` fill or its child icon. The login page picks the
  Discord variant by provider identity (`key`/`icon` `discord`), so the API's `color: '#5865F2'` is ignored.
- **Server-sent provider fills are `Button brandColor`** (ruling 3): a provider's runtime colour
  (`provider.color`) as an inline fill. It replaces the variant's classes and adds `data-brand-fill` +
  `text-foreground` + `data-brand-label="light|dark"`. **The label is picked by contrast** (operator ruling
  2026-10-04, ROK-1472): `brandLabelFor(fill)` (`web/src/lib/brand-label.ts`) returns whichever of white and
  `#0f172a` has the higher WCAG contrast on the fill, and `index.css:892-896` paints it on EVERY scheme —
  Discord blurple gets white, a light accent (`#10b981`, `#f59e0b`) gets `#0f172a`. `[data-brand-fill]` is
  NOT in the forced-white list. A static, non-interactive sample of a runtime fill uses the same two
  attributes and the same helper. Theme colours use the variants: never pass a token or a
  hand-picked hex to `brandColor`, and never hand-write `bg-[#hex]` on a button.
- **Google sign-in button** (ROK-2371): `Button variant="secondary"` with the four-colour `GoogleIcon` mark
  (`web/src/components/icons/GoogleIcon.tsx`). Google's brand rules forbid a coloured fill, so `brandColor`
  does not apply; the four colours live only inside the mark.
- **A segmented filter with an "All" option uses a sentinel value** (ROK-1653, ruling 6). `RadioGroup`
  values are strings, so "no filter" is a reserved value (`'__all__'`) mapped to `null` at the boundary:
  `value={active ?? ALL}`, `onChange={(v) => set(v === ALL ? null : v)}`. "All" is the first option and the
  only reset — a radio can't be un-checked, so re-clicking the checked option does nothing (the old
  toggle-to-clear pills are gone). Counts go in the labels (`All (12)`). When the options outgrow a phone,
  wrap the group in `max-w-full overflow-x-auto` and pass `className="[&_label]:whitespace-nowrap"` so the
  track scrolls inside its own box. Reference: `pages/admin/cron-jobs-panel.tsx::ThemeFilter`. Per-option
  hues (the cron themes' colours) are dropped — the segmented ON state is the one treatment.
- **Row action menus are `Button` rows** (ROK-1653, ruling 10): a `role="menu"` popover (`bg-panel
  border-edge rounded-lg shadow-lg p-1`) of `<Button role="menuitem" variant="ghost" size="sm" fullWidth>`,
  with `destructive-soft` for the destructive rows (Kick / Ban / Remove) — no new tone prop. `Button`
  centres its label and has no tailwind-merge, so a `justify-start` override is unreliable; left-align by
  widening the label span instead: `className="[&>[data-button-label]]:w-full"` (the span's own
  `inline-flex` then packs icon + text from the left). Reference:
  `components/ui/action-menu.tsx::ActionMenuList` (extracted from `UserManagementRow.tsx` in ROK-2140;
  `placement="inline"` lays the same rows out inside a `BottomSheet` body — the phone form of a ⋯ menu, as on
  the character page's "More" sheet), dismissed by `components/ui/use-menu-dismiss.ts`. The trigger + popover/sheet split
  ships whole as `components/ui/overflow-action-menu.tsx::OverflowActionMenu` (ROK-2344). That menu dismisses on Esc and outside click
  only; the §4.14 dropdown (`SchedulingManageDropdown`) is the one with full arrow/Home/End menu keys.

- **Action tiles** (ROK-2140, Option B of the character header): below `sm` a row of 2–3 equal actions is a
  `grid grid-flow-col auto-cols-fr gap-2` of `Button variant="secondary" size="sm" fullWidth` with
  `ACTION_TILE_CLASS` (`components/shared/character-header-layout.tsx`) — a 60px tile, 20px icon stacked over a
  `text-xs` label; overflow actions go behind a "More" tile that opens a `BottomSheet` of `ActionMenuList` rows.
  Its stat strip is `StatTile` (`bg-surface rounded-lg`, bold value over a muted label) from the same file; a
  coloured value takes a token (`text-item-level` for item level, `text-warning` for level), never a raw hue. The
  hero portrait is 72px through the portrait seam's `phone` size (`CharacterPortraitSize`), 80px (`lg`) at ≥ `sm`.
  Demo: "Action tiles" + "StatTile strip" in the Primitives section of `/dev/design-system`.
  **DON'T** paint item level with a raw purple or amber, or borrow `text-busy`/`text-warning` for it (ROK-2165);
  Blizzard item tooltips are the one exception and keep their quality yellow.

**Guard:** `components/ui/form-primitives.guard.test.ts` freezes raw `<input>` / `<select>` / `<textarea>` /
`<button>` outside `components/ui` and `dev` at `form-primitives.baseline.json`. The list only shrinks: a new
file or a higher count fails; a migration that lowers a count fails until the baseline is lowered to match.

**DON'T** hand-write an input or button class string, use a `bg-*-800` disabled fill, spell an error
`text-red-400`, or put a number input where the family around it uses sliders — the operator ruled on
that (2026-08-20) so a filter group reads as one control family. Don't paint a checkbox with `text-emerald-500`
/ `focus:ring-*` (`@tailwindcss/forms` isn't installed — those do nothing) or an `accent-[#hex]`. `ModalSearchInput`'s `focus:ring-accent`
resolves to nothing (§6.3); `SearchInput` replaces it. Don't add a headless combobox library — `Combobox` is
the in-house one (operator ruling, ROK-1646).

**Light / Dark** — the frame is tokens and flips; the ring flips with `success` (`#10b981` → `#065f46`); the
solid `primary`/`destructive` fills keep their hue with the label forced white on light, and `primary` steps to
emerald-700 `#047857` with a darker `#065f46` hover there (§6.10).
Native control chrome follows root-only `color-scheme` (`:617-631`) — check sliders and checkboxes at the
ROOT, not in a scoped preview (`design-system-tokens.md` §3). A `brandColor` fill is the caller's data and
does not flip; its label is white or `#0f172a` by contrast on the fill, the same on every scheme (ROK-1472). Rendered: `/dev/design-system` → *Forms*
(`web/src/dev/design-system/forms-section.tsx` + `forms-pickers-demo.tsx` + `forms-recipes-demo.tsx` — the
segmented "All" filter, the row menu, the one-save-at-a-time row lock and the write-only secret saved-state row).

### 4.12 Badges with counts

**DO** — absolutely-positioned circle on the trigger: `absolute -top-1 -right-1 flex items-center
justify-center min-w-5 h-5 px-1 text-xs font-bold text-white bg-success rounded-full`
(`filter-count-badge.tsx::FilterCountBadge`, ROK-1659 — shared by `FilterPanelTrigger` and `FilterFab`;
`min-w-5 px-1` over a fixed `w-5` so a two-digit count doesn't clip). Inline count pills use `px-2 py-0.5
text-xs rounded-full` with a tinted background.

**DON'T** show a zero-count badge — `FilterCountBadge` renders nothing at `count <= 0`.

**Light / Dark** — a solid-fill badge keeps the same fill in both by design (§6.10) whether it is a raw hue or,
as here, the `success` token; on a `bg-success` / `bg-warning` / `bg-danger` fill the `text-white` label is `--color-status-solid-label`: white on light and `#0f172a`
on dark (TDB:2052 — white is 2.54 / 2.15 / 2.77:1 on dark `#10b981` / `#f59e0b` / `#f87171`, `#0f172a` 7.04 / 8.31 / 6.45:1). One fill exception: every `bg-emerald-600` (buttons, and also badges, dots
and toggle tracks such as `VetoGameCard`, the healer role colour, `identity-sections`) steps to emerald-700
`#047857` on the light schemes. That is intended: the darker green keeps or gains contrast on a light
surface, and a forced-white label on it is 5.48:1 (3.77:1 on `#059669`). A tinted pill must use `bg-<hue>-500/10` + `text-<hue>-400` to pick up the
remap.

### 4.13 Journey hero — one component, every phase, every width

**DO** — mount `JourneyHero` (`web/src/components/shared/journey-hero/JourneyHero.tsx`) for any lineup or
scheduling-poll phase card; it is the same component on phone and desktop. Top to bottom it renders
(`:201-229`): badge line → **headline row first** (the task copy, prefixed by a 20px `bg-success` ✓ disc
once the viewer's part is done, `:163`) → a **4px progress line** (`h-1`, `:54`) with a `step N of M` meta
→ cta / exit-condition / cue / hint → the full-width `manage` slot (`:226`).

- **Chip slot.** The headline row's right cluster takes the `action` chip then ONE `headerAction`
  (`HeroHeadline`, `:118-139`). The cluster is `CONTROLS_CLS` (`:29-30`): `flex-none` on a phone,
  shrinkable and capped at `lg:max-w-[44%]` from `lg`, while the headline keeps `lg:basis-[56%]` and never
  shrinks (`:146`) — the controls wrap onto a second line first.
- **Progress line.** Replaces the old dot ribbon but keeps its semantics: `<ol aria-label="Lineup
  progress">` with `aria-current="step"` (`:35`, `:74`) — smoke specs and assistive tech depend on it. The
  fill is `bg-success` on the `action` tone, `bg-edge-strong` otherwise (`:51`); `hideSchedulePhase` drops
  the fourth label, `noRibbon` drops the line.
- **Tone borders.** `BORDER_CLS` / `BADGE_CLS` (`:14-24`): `action` = `border-success/30` + `text-success`,
  `waiting` = `border-edge` (neutral), `set` = `border-warning/30` + `text-warning`. `waiting` / `set` also
  get the done pill (`"✓ You're done here"` / `"✓ You're set"`, `pillLabelFor`, `:104-109`).
- **Manage slot.** Phones pass the Manage row in `manage`; desktop passes the dropdown in `headerAction`
  instead — see §4.14 (`SchedulingToolbar.tsx:58-80` is the reference wiring).

**DON'T** fork a per-page hero, re-add the dot ribbon, or put a second button in `headerAction` — one
control per phase, and everything else goes in Manage.

**DON'T** "fix" the inline CTA's `bg-emerald-600` (`HeroCta`, `:172-178`) to `bg-success`: `index.css`
forces the white label (and the light emerald-700 repaint) off that exact class, so the token would ship a dark label on the light schemes
(§2.2 D-6). Conversely the ✓ disc's `bg-success text-white` (`:163`) is correct as written.

Rendered: `/dev/design-system` → *Pattern — journey hero* (`web/src/dev/design-system/hero-section.tsx`).

**Sheet vs shipped** (hero sheet v8, §7 row 1): the sheet says the chip "shortens to the count + avatars on
phones"; what ships is `LineupParticipantsButton size="touch"` — label + up to four avatars at every width
(`LineupParticipantsButton.tsx:99-103`), with the `aria-label` carrying the full name. Treat the shipped
form as current until the operator rules otherwise.

### 4.14 Manage — a sheet on phones, a dropdown on desktop

**DO** — one trigger labelled `Manage poll ⋯`, one action list (Add Participants / Remove Participant / Remind
Voters / Cancel Poll), two shells chosen by `useMediaQuery(DESKTOP_MQ)` (`lib/breakpoints.ts:15`):

- **Below 1024px** — `SchedulingManageButton` (`web/src/components/lineups/cycle-4/SchedulingManageSheet.tsx:95-118`)
  in the hero's `manage` slot: a full-width 44px row (`SCHEDULING_MANAGE_BUTTON`,
  `scheduling-action-button.ts:45-49`) opening a `BottomSheet` of 52px rows.
- **1024px and up** — `SchedulingManageDropdown` (`SchedulingManageDropdown.tsx:27`) in the hero's
  `headerAction`: a 36px trigger opening a 232px `role="menu"` popover (`:75`) with menu keyboard handling
  (arrows wrap, Home/End, Esc returns focus). The traversal lives in `web/src/components/ui/menu-keys.ts` (§3.1), shared by every menu — the header Hubs menu (`hubs-nav-menu.tsx`, ROK-1875) is a non-Manage example of the same dropdown shell; its "Your hubs" and "Popular hubs" (ROK-2152) sections are one arrow-key cycle, since the traversal collects every `menuitem`. The popover stays **mounted** and toggles `hidden`, because
  each action owns its own confirm modal.

Both shells render the SAME action components (`variant="row"`), so hooks, gates and in-flight copy are
never duplicated. Members and read-only polls get nothing (`useCanManagePoll`).

Remove Participant (ROK-2020, `SchedulingRemoveMemberAction.tsx`) is the worked example of "a new creator
action is a new row": it renders the row in both shells and owns a `Modal` that lists the poll roster minus the
creator (a `destructive-soft` `sm` "Remove" per person), then swaps to a confirm whose footer is Cancel
(`secondary`) + `destructive` "Remove" (`loadingLabel` "Removing…"), unclosable while the request is in flight
(the §3 unlink-confirm idiom). The removal is optimistic on the roster cache. The toolbar's shared Participants
modal stays read-only; removal lives only here.

**DON'T** build a third shell, a phone-only modal, or a row of buttons in the hero header (the ROK-1582
overflow this replaced). A new creator action is a new row in both shells, not a new button.

Both shells are tokens only (`bg-surface`, `border-edge(-strong)`, `hover:bg-overlay`) — no raw hues to
migrate; they flip with the family.

**Related usage — Valheim claim confirm + admin owner sheet (ROK-1836).** `OwnerDialog`
(`plugins/valheim/character/owner-dialog.tsx`) is the §4.4 split rather than a dropdown — `Modal` at ≥1024px
(`DESKTOP_MQ`), `BottomSheet` below — because each flow is a single confirm/edit, not an action list:
"Claim this character" (signed-in member, unclaimed only) confirms then POSTs; a 409 says someone claimed first
and refetches. Admin "Change owner" holds a member `Combobox` search, `Assign` (disabled until a member is
picked), `destructive` "Remove owner", and the claim history newest first. Same rule as above: one shell switch,
one set of action components, no phone-only modal.

### Pattern note — core lazy route → plugin page (ROK-1836)

**New pattern: a core lazy route mounting a plugin page.** `/valheim/characters/:id` is declared in core
`app-routes.tsx` and lazy-loads `plugins/valheim/pages/valheim-character-page.tsx` through `lazy-routes.ts`
(`lazyWithRetry`), so the plugin page stays out of the main bundle and core imports nothing else from the
plugin. A plugin page is added this way (one route line + one lazy entry), and links to it come from the plugin's
own route helper (`lib/valheim-routes.ts`), never a hand-written path. **The route element is always wrapped in
`<PluginRoute slug="…">` (`components/routing/plugin-route.tsx`, ROK-2358)**: it renders nothing until the
plugin list settles, then the page while the plugin is active, else `fallback` (default `NotFoundPage`; Addon
errors redirects to General, `/p/guild/:slug` shows its own card not-found so off reads like unknown).

**Plugin rows in Admin → General (ROK-2099).** A plugin page under `/admin/settings/general/…` gets its
sidebar row through `buildNavSections`'s 4th parameter, `pluginGeneralItems` (`admin-nav-data.tsx`), placed after
Logs. The plugin declares its rows in its `register.ts` through
`PluginHandle.registerAdminGeneralNavItems` (WoW: `ADDON_ERRORS_NAV_ITEMS` from
`plugins/wow/admin/addon-errors-route.ts`); core reads them from the host API `plugins/admin-nav-items.ts`
(`useAdminGeneralNavItems()` — only ACTIVE plugins' rows) in `admin-sidebar.tsx` and `more-drawer-submenus.tsx`,
never importing the plugin (boundary guard `pelican-core-boundary.guard.test.ts`); its `PluginRoute` redirects to General while the plugin is off.
Operators never see these rows (General is filtered to `OPERATOR_SETTINGS_PATHS`).

### Pattern note — raised centre bottom-nav action (ROK-1875)

**DO** — the phone bottom bar (`bottom-tab-bar.tsx`, below 768px) is five even `grid-cols-5` columns, so
every slot is 64px at 320px, 75px at 375px and 86px at 430px: "Calendar" (the longest label, ~42px at
`text-[10px]`) never truncates and nothing overflows. The centre slot is the raised Hubs circle
(`BottomHubsButton`, §3.2). It stays inside its own column (56px in ≥64px), so it never covers a neighbour's
icon or label; FABs (`FAB`, `FilterFab`) keep `right-4` at `bottom: 72px`, clear of the centre column at
every phone width. The bar keeps its `env(safe-area-inset-bottom)` padding (inert until `viewport-fit=cover`,
§4.4). From 768px (landscape phones included) the bar is gone and the header's Hubs menu (§4.14) takes over,
wearing the same circle at 28px (`HubsCircle size="inline"`; operator ruling 2026-10-21) so Hubs reads as one
thing on every width — circle + "Hubs ▾" from 1024px, circle + chevron at 768–1023px.
The More drawer lists **no** hubs (ROK-1890, operator 2026-10-21): the bottom button's "Your hubs" sheet replaced its "Your hubs" block and "Browse all hubs" row, and a viewer in no hubs reaches `/hubs` through the button's plain link, or — with a popular hub to suggest (ROK-2152 Q1) — through the sheet's "Browse all hubs".

**DO** dock anything fixed or sticky above the bar with `--bottom-nav-clearance` (`index.css`: `--bottom-nav-height`
3.5rem + `--bottom-nav-raise` 1.5rem + the safe-area inset) — e.g. `bottom-[var(--bottom-nav-clearance)]`
(game-time `SelectedBlockInspector`, hub `ArrangeFooter`), `bottom-[calc(var(--bottom-nav-clearance)+0.5rem)]`
(`DayBlockEditor`).

**The shell owns the page-bottom clearance (ROK-2156).** `Layout.tsx`'s `<main>` pads
`pb-[max(calc(var(--bottom-nav-clearance)+1rem),var(--filter-fab-clearance))] md:pb-0` below 768px, except on the
full-screen wizard routes where the bar does not render (`hidesBottomTabBar`, `bottom-tab-bar-routes.ts`).
**DON'T** add a phone bar clearance to a page — it doubles the gap; a page keeps only its own `md:`/`lg:` bottom
padding. `bottom-nav-clearance.guard.test.ts` pins the shell padding and fails on two page patterns: any
`pb-[…--bottom-nav-clearance…]` under `components/`, `pages/` or `plugins/`, and, in `pages/` files, a phone-only
pad of 5rem or more that the same class string resets at `md:` (`pb-24 md:pb-6`, `pb-[6rem] md:pb-0`). `Layout.test.tsx`
renders a padded route (`/events`) and an unpadded wizard route (`/onboarding`).

**DON'T** add a second raised slot, give a tab a fixed `min-w-[…]` (it overflows at 320px), or dock a fixed
or sticky element to the bare `bottom: 3.5rem` bar height — the circle's 24px lift would cover it.

### Pattern note — signed-out plugin public card page (ROK-1813)

**New pattern: a plugin-owned page a signed-out visitor opens from a shared link.** `/p/guild/:slug` sits beside
`/p/lineup/:slug` and `/w/:slug` outside `AuthGuard` in `app-routes.tsx`, and lazy-loads
`plugins/wow/public-card/public-guild-card-page.tsx` (the ROK-1836 core-lazy-route → plugin-page note). Rules:

- **No back button** (§4.9) — the visitor did not navigate here from inside the app. One centred card (§4.2,
  `bg-surface border-edge rounded-lg`, `max-w-[560px]`), crest initials (`crestInitials`) instead of any uploaded image.
- **Headline state** is a `StatusChip` with the §4.21 tones (open → success, limited → warning, closed → neutral);
  wanted rows are **read-only pills** (§4.3) — not toggles, so no 44px chip geometry.
- **Apply** is an `<a>` styled with `buttonClass('primary')`, `target="_blank" rel="noopener noreferrer"`, and only for an
  `https:` URL (an `http:` one hides it).
- **`useNoIndex()`** (§3.3) on the page, plus `X-Robots-Tag` + `Cache-Control: no-store` on the API read, so turning the
  card off lands at once.
- **One not-found state** (`public-guild-card-not-found`) for off / unknown / malformed / hidden — identical wording, so a
  visitor cannot tell an "off" card from a typo.
- **The editor side** lives in the hub's settings sheet as a `SettingsSection` + `SettingsSwitchRow` (off by default), and
  while on a read-only mono `Input` with the absolute link + an icon-only `CopyButton` at 44px, then a `text-xs text-dim`
  line naming what is never shown. Only `canEdit` viewers see it. The WoW module stacks it with the Blizzard roster section
  through `WowSettingsSections` (`HubModule.settingsSections` is one slot — wrap, don't replace).
- **DON'T** add hub links, member names, ids or free-text notes to a public card; the DTO is `.strict()` for that reason.

Rendered: `/dev/design-system` → "Pattern — signed-out plugin public card".

### 4.15 Week strip — three bands, two tones, a busy cap

**DO** — use `WeekStrip` (`web/src/components/features/game-time/phone/WeekStrip.tsx`) for any
seven-day-at-a-glance picker. Each day is **three bands** (`STRIP_BANDS` — day / evening / late,
`phone-week.utils.ts`), each one bar (`BandBar`, `:201-225`):

- **Viewer mode** — `full` / `partial` / `none` (`bandKind`, `phone-week.utils.ts:109`) painted
  `bg-success` / `bg-success/50` / `bg-edge` (`BAND_FILL`, `week-strip.fills.ts`). Never a busy cap.
- **Group mode** — `all` / `most` / `few` / `none` (`groupBandKind`, `group-day.utils.ts:144`; thresholds
  ≥ 0.999 / > 0.5 / > 0 mirror `computeHeatmapBg`), painted by the success → warning → danger ramp
  `bg-success` / `bg-warning/70` / `bg-danger/50` / `bg-edge` (`GROUP_FILL`). A band reports its **best**
  hour, so the bar agrees with the cells the viewer sees after tapping.
- **Two-tone (best / other).** A band whose hours disagree paints BOTH tones split by a sliver of
  `--color-surface`: class `.strip-bar-split` (`index.css:88-93`, a 105° gradient 0–46% / 46–54% /
  54–100%) fed `--bar-l` / `--bar-r` from `GROUP_GRADIENT` (`WeekStrip.tsx:213-214`). `GROUP_GRADIENT` is
  `GROUP_FILL` spelled as `color-mix(in oklab, var(--color-…) N%, transparent)` — a **matched pair**,
  asserted key by key in `WeekStrip.test.tsx`; keep `in oklab` (Tailwind's own `/70` interpolation).
- **Busy cap.** A band containing an hour someone is committed in wears `bg-busy` on its **right 30%**
  (`absolute inset-y-0 right-0 w-[30%]`, `:217-220`), on solid and two-tone bars alike — not a
  full-height overlay, not a dot.

- **Away tile (ROK-1585, ROK-1595).** An away day replaces its bars with the 19px "away" word on a
  dashed `border-edge-strong` tile (`bg-overlay/40`). A day away only because of a **synced calendar** is
  the quiet variant — the same dashed border on **no fill** (`bg-transparent`) with an 8px calendar glyph
  stacked over the word, `data-away-source="calendar"`, aria "…, away from calendar". Feed it
  `awaySourcesOfWeek` (`phone/away-days.ts`); a plain `Set` still means manual. Manual wins when both cover a day.

**DON'T** introduce a second colour language for the same data, hand-write an rgba gradient (the maps are
exported for reuse), or change one map without the other.

**Synced away rows (ROK-1595 S1).** In the "I'm away" list (`away/AwayUpcomingList.tsx`), calendar-derived
rows sit under a `border-edge-subtle` hairline reading "From your calendars" (left, `text-muted`) ·
"Synced N min ago" (right, `text-dim`), and are **quiet**: `border-edge-subtle bg-transparent` with a
`font-medium text-muted` title, versus the manual row's `border-edge bg-panel` + `font-semibold
text-foreground`. Their action is **Ignore** (`text-muted`), never Remove.

Rendered: `/dev/design-system` → *Pattern — week strip* (`web/src/dev/design-system/week-strip-section.tsx`) — the
*Away tiles* frame (strip) and the *Away rows* frame (the real `AwayUpcomingList`, one manual + one synced row).

### 4.16 Busy marker + label grammar

**DO** — "someone is committed elsewhere in this hour" is a **left edge, not a fill**; the heat fill under
it is untouched. Classes live in `web/src/components/features/game-time/week/group-marks.classes.ts`:
`BUSY_EDGE_4` (4px, the desktop week cell, `:11-13`) and `BUSY_EDGE_5` (5px, the wider phone day row,
`:15-17`), both `before:bg-busy`. The same file owns the other marks — `SLOT_MARK` (2px dashed
`outline-slot`, inset 3px), `PICKED_MARK` (`ring-success`), `DISABLED_MARK` — composed by
`weekCellClass`.

The label is a **count clause**, never a standalone badge: the count line is `free · busy · stale` — busy
straight after the free count, so a narrow cell never loses it (ROK-2167 ruling 2026-11-10, option A) —
built by `groupCellCountClauses` (`group-day.utils.ts:58-66`; long form `N free · N busy · N stale · N unknown`,
`grid-cell.utils.ts:90-102`, and the desktop aria-label "5 free, 1 busy, 1 stale" follow the same order) and
rendered by `GroupCountClauses` (`GroupCountClauses.tsx:10` paints the busy clause
`font-medium text-busy`) inside the desktop and phone chips (`GroupWeekCell.tsx:32`, `GroupDayView.tsx:188`).
It reads `2 free · 1 busy · 3 stale`. The whole count sits on the `COUNT_CHIP` surface chip (ROK-2167 — the
label-chip pattern, "a label on a tinted/translucent fill" above), because no text token clears AA straight on
the strongest dark heat fills. **The chip wraps, it never truncates:** each clause is a `whitespace-nowrap`
span and the clauses are joined by a plain space, so a line wider than the chip's `max-w-[calc(100%-10px)]`
breaks BETWEEN clauses (the second line starts `· 8 stale`), never inside `8 stale`. A full desktop cell gets
a two-line chip (24px); the cell stays `h-10`. The desktop chip sits at `top-0.5` (`GroupWeekCell.tsx:31`), so a
two-line chip spans y 3–27 and clears both the picked ring / slot outline above it and the `CornerLabel`
("Suggested" / "N voted", `bottom-[3px]`, y 27–37, `:39`) below it.

**DON'T** paint a busy hour purple **in a group view** (the poll heatmap, the group week, the group day), drop
the clause into a pill, or hand-write another `before:` edge. The one exception is the viewer's OWN grid,
below (operator ruling F-1, ROK-1595).
Known drift: `GroupDayView.tsx:149` still declares a local `BUSY_EDGE` identical to `BUSY_EDGE_5` instead
of importing it — reuse the export when you next touch that file.

Rendered: `/dev/design-system` → *Pattern — group marks and legend* (`web/src/dev/design-system/group-marks-section.tsx`).

**Own-calendar busy band (NP-1, ROK-1595 S2).** On the viewer's OWN game-time grid (phone `DayBlockEditor`,
desktop `GameTimeGrid` via `GridOverlayLayer`), each `calendarBusy` range from their synced calendar is a
**band**, not an edge: `CalendarBusyLayer.tsx` draws a translucent `bg-busy/30` fill (spec F-1; 30% per operator R4, 2026-10-13) — only on hours inside the viewer's game time (`busyInsideGameTime`, operator R5) — with a `border-l-4
border-busy` edge and the label "Busy · Google Calendar" (`busyBandLabel`, provider name from
`PROVIDER_CALENDAR_NAME`). It sits above the slot blocks (`z-[9]`, over `SlotBlockLayer`'s `z-[8]`) so it reads
over a free block, and is `pointer-events-none` throughout so editing is untouched. Positions come from the
visible-hours index (`busyRunsForDays` in `calendar-busy.utils.ts`), so a window that wraps past midnight
lines up; `dayOfWeek` is the display convention (0 = Sunday). The day header appends the same count clause
grammar as above: `DayPager` reads `3h free · 1h busy` with ` · Nh busy` in `text-busy`. Why a fill here and
an edge in group views: the group edge says "someone else is committed", layered over a heat fill that must
stay readable; on your own grid there is no heat fill, and the band IS the information. Render exactly what
`calendarBusy` says; own-copy dedupe is server-side. **The label sits on a chip** (ROK-2165): `inline-block
max-w-full truncate rounded-sm bg-surface/70 px-1`, clipped by the band's `overflow-hidden`. Why: the band always
sits on an emerald slot block, on which `text-foreground` alone is 4.17:1 in dark (2.67 selected) and under the
busy fill 3.91 / 2.89 — no busy alpha or hue reaches AA. On the chip it is ≥10.8:1 in both families;
`semantic-tokens.guard.test.ts` composites the whole stack. Rendered: `/dev/design-system` → *Pattern — own-calendar
busy band and radio cards* (`calendar-busy-section.tsx`).

### 4.17 The hours window

**DO** — every game-time grid defaults to the **evening** and opens both ways with `▴ Show earlier` above
and `▾ Show later` below, so all hours stay reachable. Two things are true at once (spec §4.3 row A):

- **Base window: 6 PM – 1 AM.** The profile Game Time surfaces — phone drawer (`splitHourRange`,
  `web/src/components/features/game-time/phone/phone-window.helpers.ts:46-52`) and desktop profile grid
  (`desktopHourRange`, `:72-76`; `use-desktop-profile-window.ts:7`) — show every hour outside the two
  bands.
- **Full range: 6 AM → 5 AM.** `EARLIER_HOURS` = 6 AM – 6 PM (`:32`), `LATER_HOURS` = 1 AM – 6 AM
  (`:35`), labelled `▴ Show earlier (6 AM – 6 PM)` / `▾ Show later (1 AM – 6 AM)`
  (`use-desktop-profile-window.ts:17-19`). The profile surfaces remember the choice per device
  (`rl.gameTime.profileWindow`).
- **Poll surfaces use `CHECK_HOURS`** (`phone-week-check.helpers.ts:21`, hours 17–23): the week-check
  drawer (`PhoneWeekCheckStep`), `PhoneGroupAvailability`, and the desktop group week view
  (`useWeekHours`, `week/use-week-hours.ts:47-56`, whose rows read 5 PM – 11 PM; its bands are 6 AM – 4 PM
  and 12 AM – 5 AM).
- **Auto-open.** A band opens by itself while a required hour (a slot mark, a pick, the current start, a
  claimed hour) lies inside it, until the viewer toggles it — **the explicit toggle then wins and is not
  persisted** (`use-week-hours.ts:26-38`).

**DON'T** add a third hour constant or a per-page window; import these.

**Sheet vs shipped:** the sheet specifies one evening window (6 PM – 1 AM) everywhere. The poll surfaces
ship `CHECK_HOURS` (hour 17 first) instead, so the desktop group week view starts at 5 PM and ends at
11 PM. Documented as it ships; aligning it is a product call, not a docs fix.

### 4.18 Tablet breakpoint — phone layouts below 1024px

**DO** — the phone/desktop split is **1024px (`lg`), not 768px (`md`)**: iPads in portrait (768–834px)
and the iPad mini in landscape get the phone layouts (sheets, drawers, one-day module, Manage sheet). In JS
import `DESKTOP_MQ` / `PHONE_MQ` from `web/src/lib/breakpoints.ts:14-18` and pass to `useMediaQuery`
(e.g. `SchedulingToolbar.tsx:50`, `FilterPanel` in `filter-panel.tsx`); in CSS use `lg:` on the same component so the
two halves agree (the toolbar's `lg:sticky`, `SchedulingToolbar.tsx:54`). Known drift: `Layout.tsx:48`
hand-writes `'(min-width: 1024px)'` — right value, wrong spelling; switch it to `DESKTOP_MQ` when next touched.

**DON'T** hand-write `'(min-width: 768px)'`, or put an `md:` prefix next to a `DESKTOP_MQ` check — that
is a tablet bug. Pages outside the scheduling / game-time / profile surfaces keep their own breakpoints
until someone moves them deliberately.

### 4.19 Legend copy (group week view)

**DO** — the desktop group week view's key is `GroupWeekLegend`
(`web/src/components/features/game-time/week/GroupWeekLegend.tsx:28-44`): four keys in this fixed order,
verbatim — **More people free · Someone busy · Your events · Already suggested** — plus a right-aligned
members clause (`membersClause`) only when freshness data exists. Each swatch is painted by the **same**
helper the cells use: `computeHeatmapBg({ available: 1, total: 1 })`, `BUSY_EDGE_4`,
`getGameTimeBlockStyle`, and `border-dashed border-slot`.

**DON'T** hand-draw an approximate swatch or reword a key; a new mark gets a new key in the same
component. (The legend came in with ROK-1588; hero sheet v8 has no legend.)

### 4.20 Touch chip + pill recipe (44px)

**DO** — a tappable chip in a phone hero or toolbar is at least 44px tall. The shipped recipe is
`LineupParticipantsButton`'s `touch` size (`web/src/components/lineups/LineupParticipantsButton.tsx:37-38`):
`inline-flex items-center gap-2 rounded-full border min-h-[44px] px-3 py-2 text-sm border-edge-strong
bg-surface text-foreground`, dropping to a 36px chip from `lg` (`lg:min-h-[36px] lg:px-3 lg:py-0
lg:text-xs`, `:28`). `hero` = compact pill below `lg` + the same 36px desktop chip; `compact` = the
archived-header pill. Reuse the component (or its `SIZE_CLS` entry) — never a copy of the string.

**DON'T** confuse this with the §4.3 *filter* chip (an `aria-pressed` toggle with an amber ON state): the
touch chip is a secondary button on the surface, tokens only, identical grammar in both families.

### 4.21 Status-chip matrix (admin diagnostics, ROK-1716)

**DO** — for a grid of read-only HTTP/health statuses (rows = subject, columns = region/target, one small
chip per check in a cell), follow `web/src/plugins/wow/components/forever-probe-matrix.tsx`: the table sits
inside `ScrollCollapsible` (collapsed by default), in its own `max-w-full overflow-x-auto border border-edge
rounded-xl` box so a phone never gets page overflow; header row `border-b border-edge bg-surface/50`, body
`divide-y divide-edge` (the admin logs/backups table idiom). Chips are `rounded-full border text-xs font-mono`
with a tone map on tokens only: success `bg-success/10 border-success/30 text-success`, warning and danger the
same recipe, neutral/expected-refusal `bg-panel border-edge text-muted`. Put a one-line legend above the
table saying what each chip in a cell means, and a `title` on every chip.

**Module-extended list table (ROK-1830).** The hub's Members list is the read-only sibling: the same
`max-w-full overflow-x-auto border border-edge` box + `useMediaQuery(DESKTOP_MQ)` split, except the columns
come from the active plugin's hub module rather than the file
(`web/src/components/hub/hub-member-table.tsx`, driven by `HubMemberColumn`). Rules for that shape: every
column carries a `header`, which is the `<th>` on desktop only — a phone card carries no field labels, so the
first column is the row's identity line and the rest wrap into one unlabelled meta line. Every cell must
therefore read on its own — a `cell` that can render `null` (WoW's Main / Raid role) would leave an orphan
label. A grouped list draws its band as a
`<th scope="colgroup">` row on `bg-panel` (phone: the same line above the card group), never a second table;
any per-row accent is a `border-l-2` on the first cell with a token class the module supplies. Tools above
the box are the shared `SearchInput` (max-width `xs`) and, when a column offers grouping, a `Checkbox`
labelled `Group by <header>`, with a `text-xs text-muted` count line between them and the box.

**Editable admin table (ROK-1094).** When each row carries controls (pickers, a `Switch`, a ghost button),
keep the same box/header/divider idiom at ≥1024px and switch to one stacked card per row below it via
`useMediaQuery(DESKTOP_MQ)` (§4.18) — reference `web/src/plugins/pelican/slots/pelican-servers-table.tsx`;
the status chip in each row stays read-only. In table mode the column header is the label: pass
`inline` to `GameSearchInput` (label goes `sr-only`, no selected-game line under the box) and `hideLabel`
to a `Field`-based control, so each cell doesn't repeat it; card mode keeps the visible labels.

**Member-facing live status (ROK-1776).** One chip per subject instead of a grid: the event page's
`web/src/components/events/GameServerStatusChip.tsx` renders a `StatusChip` (`components/ui/status-chip.tsx`) for the
event's game, followed by a `text-xs text-muted` "checked N min ago" (the shared `lib/synced-ago.ts` wording). Several
servers for one game collapse to the **worst** state plus a count ("1 of 3 servers offline"), with every server's
name and state in the `title`; a check older than the contract's `GAME_SERVER_STATUS_STALE_MS` degrades to the neutral
"Server status unknown". It renders nothing when no game-server provider plugin is active or the game has no mapped,
visible server, and never shows an address, port or panel id.

**DON'T** use this for anything clickable: these chips are read-only. A tappable chip is §4.20. A filter
toggle is §4.3.

---

### 4.22 Server-schedule layer (plugin calendar layers, ROK-1774)

A plugin draws **non-event time** on the Week/Day grid through `PluginHandle.registerCalendarLayer`
(`web/src/plugins/calendar-layer.ts`): it supplies items (`window` spans and `marker` instants with
pre-formatted text), the host draws them. First user: Pelican game-server schedules
(`web/src/plugins/pelican/calendar/`). Month and Schedule draw **no bands** (ROK-1775): Month shows one
muted glyph per day with any item, Schedule shows muted one-line rows between the event cards. The viewer
can switch a layer off from the calendar Filters panel (**Layers** → a `Checkbox` per layer that declares
a `filterLabel`; the Filters badge counts hidden layers; persisted as the `calendarHiddenLayers` preference).

**Tokens.** Band: a 135° hatch of `color-mix(in oklab, var(--color-edge-strong) 25%, transparent)` 6px
stripes over transparent, a 1px `--color-edge` left edge, no radius, label `text-[11px] leading-tight
text-dim`. Tick: `border-t-2 border-solid border-edge-strong`. Glyph: a 16px `rounded-full bg-surface
text-muted ring-1 ring-edge-strong` button with a power icon, `focus-visible:ring-success`. Tooltip:
`bg-surface border border-edge-strong rounded-md shadow-lg text-xs`, line 1 `text-foreground`, line 2
`text-muted`, `max-w-[16rem] break-words`. No new tokens.

**DO**
- Keep the band behind events (`backgroundEvents`, `pointer-events: none`) — an event under a band must
  stay clickable. The glyph is the ONLY layer element that takes the pointer; it stops pointer/mouse/touch
  down so react-big-calendar's slot selection never starts on it.
- Let tooltips **wrap** (`break-words`); never truncate a server name or a time in a tooltip. A band
  label is one line: it ellipsizes when the band is narrow or short, and it hides entirely on a band
  shorter than one line. The full text stays in its `title` and in the band's screen-reader text. A
  window crossing local midnight is split per day; later segments read "… (cont.)" (the host adds it).
- Open the tooltip on hover, keyboard focus or tap (a second tap, a tap elsewhere or Escape closes it).
  Place it with `placeTip`: open right when it fits, otherwise toward the side with more room, with
  `max-width` capped to that room, so it never leaves the grid on any column or on a 375px phone.
  Markers at the same local minute share one glyph whose tooltip lists each one. The glyph's
  `aria-label` carries the tooltip lines.
- Zone every item with `useTimezoneStore.resolved`, the same as events.
- **Month:** render the glyph through react-big-calendar's `components.month.dateHeader`
  (`LayerMonthDateHeader`) so events are untouched; one glyph per local day that has ANY window or marker
  (a window crossing midnight counts on each day it touches), tooltip opens **below** the glyph and lists
  the day's items by time (`groupLayerItemsByDay`). While it is open the row and month view stop clipping
  (`calendar-layers.css`).
- **Schedule:** interleave `ScheduleLayerRow`s with the day's events by time (`mergeScheduleRows`; a layer
  row comes first on a tie). `text-xs text-dim`, a 12px power icon, no fill, no border — quieter than any
  event card — and the text **wraps** (`break-words`) so the end time and server name stay visible.
  A day with only layer rows (no events, not today) is still listed, with a muted `text-dim` day header
  (`data-layer-only`), so a server window on an event-free day is visible (Lead ruling); it drops out again
  when the layer is off or filtered out.
- **Filter toggle:** gate in `useCalendarLayers` (a hidden layer's `useItems` gets `enabled=false`, so it
  never fetches), not in a view. Off, inactive plugin, or a game filter that excludes the items → the view
  draws nothing.
  For a signed-in viewer, checkbox layers stay off until their saved preference has loaded (the store's
  `hydrated` flag), so a hidden layer never flashes or fetches on a cold load; the set resets on logout
  or a viewer change. Rendered: `/dev/design-system` → *Filters · Layers checkbox*.

**DON'T**
- Use the busy (§4.16), slot, heatmap or game colours for a layer — each already means something on
  this grid. A layer is neutral `edge`/`edge-strong` only.
- Make the band or tick interactive, or give a layer its own game filter: the page's game filter
  (§4.3 / `filter-entry.tsx`) applies client-side. The only per-layer control is the show/hide checkbox.
- Draw bands in Month or Schedule, put more than one glyph in a month cell, or `truncate` a Schedule row.
- Import a plugin from core: `components/**`, `pages/**` and `plugins/calendar-layer*.ts` never import
  `plugins/pelican/**` (`pelican-core-boundary.guard.test.ts`).

**Where it lives.** Host pieces: `web/src/components/calendar/layers/` — `calendar-layers.css` (band +
tick z-order), `LayerWindowLabel.tsx`, `LayerMarkerTick.tsx`, `LayerGlyph.tsx` (tooltip + flip),
`LayerDayColumnWrapper.tsx` (ticks per day column), `CalendarLayerGrid.tsx` + `calendar-layer-context.ts`
(grid ref for the flip), `calendar-layer-events.ts` (zoning, midnight split), `layer-tip-placement.ts` (`placeTip`),
`use-calendar-layer-data.ts`; ROK-1775 adds `calendar-layer-days.ts`, `LayerMonthDateHeader.tsx`,
`schedule-layer-rows.ts`, `ScheduleLayerRow.tsx`, `use-zoned-layer-range.ts`. Rendered: `/dev/design-system` → *Pattern — server-schedule layer*
(`calendar-layer-section.tsx`). Smoke: `scripts/smoke/calendar-server-layer.smoke.spec.ts`.

---

### 4.23 Notification bell (per game, per group) and notification-type anchors (ROK-1797, ROK-1832)

**DO** — one presentational primitive, `NotifyBell` (`components/notifications/notify-bell.tsx`, panel body +
popover shell in `notify-bell-panel.tsx`), and a thin adapter per subject that feeds it from its mute hook:
`GameNotifyBell` (`pages/game-detail/`, beside the heart, `useGameNotificationMute`, testIds `game-notify-*`) and
`HubNotifyBell` (`components/hub/hub-notify-bell.tsx`, first in the hub hero's action row before the Leader
settings trigger, `useHubNotificationMute`, testIds `hub-notify-*`). The group bell renders only for a real
member (`viewer.role` member/officer/leader AND `viewer.notificationsMuted` present — staff non-members get
none). The next "notifications for this one thing" is another adapter, never a fork:

- **Trigger** — `Button variant="secondary" iconOnly` (44px) with `BellIcon` (on) or `BellSlashIcon` (muted),
  `aria-haspopup="dialog"` + `aria-expanded`, and a label that states the state ("Notifications for X: muted").
  It *opens* a panel, so it is not `aria-pressed`.
- **≥1024px (`DESKTOP_MQ`)** — a portalled `role="dialog"` popover placed by `usePortalTarget` +
  `useAnchoredPopup` (outside press closes; Esc closes and returns focus to the bell), in the §4.11 popover
  tokens `bg-panel border border-edge rounded-lg shadow-lg p-3`, `w-80`.
- **<1024px (phones and the tablet project)** — the same body in a `BottomSheet` (§4.4). One body
  (`NotifyPanelBody`), two shells, as §4.14.
- **Body** — a `Switch` (checked = notifications **on**) labelled "Notify me about <subject>", one
  `text-sm text-muted` hint line (`mutedHint`), and a `text-success` "All notification settings →" `Link` to the
  subject's `#notif-<type>` row (`settingsHref`). Toggling writes optimistically and rolls back with
  `toast.error` (§4.8).

**Settings side.** `MutedGamesList` (`components/profile/muted-games-list.tsx`, `data-testid="muted-games-list"`)
sits under the "Subscribed Games" row on `/profile/notifications`: a game `Link` + `Button variant="ghost"
size="sm"` "Unmute" per item, a quiet `text-xs text-muted` line when empty. Every notification-type row carries
`id="notif-<type>"`, `tabIndex={-1}` and `focus:ring-2 focus:ring-success/80` (the §4.11 ring token, `focus:` rather
than `focus-visible:` because the row is only ever focused programmatically). `useNotifTypeHashFocus()` scrolls
(`block: 'center'`) and focuses the row named by `location.hash` **after the preferences load** — the rows sit
behind a skeleton, so a scroll on mount misses them; an unknown anchor does nothing. Link to a row as
`/profile/notifications#notif-<type>`. Under the section subtitle a `text-xs text-muted` hint line (heroicons `InformationCircleIcon` + a `text-secondary font-medium` lead, `data-testid="notif-channels-hint"`) says the bell and Discord switches are separate, and each row may carry a `text-xs` caption under its description (`notificationRowCaption`, `components/profile/notification-row-caption.ts`, `data-testid="notif-row-caption"`, ROK-2290): `text-success` "Discord DM only" when the bell is off and the Discord switch is on, `text-muted` "Muted" when every *visible* channel is off, nothing otherwise — a hidden Discord column (not linked / bot down) never yields "Discord DM only". The legacy `/profile/preferences/notifications` route redirects through `RedirectKeepingLocation`, which keeps `?search` and `#hash`; never use a bare `<Navigate to>` for a route a DM can link to.

**Columns (ROK-2316).** The matrix shows two columns, In-App (the bell) and Discord, the latter only
when the member has Discord linked and the bot is up. There is **no Push column**: nothing sends a push notice
(no web push, no service worker, no mobile app), so the switch would do nothing. The `push` key stays in the
stored preferences and the contract; add the column back in `ALL_CHANNEL_META`
(`NotificationPreferencesSection.tsx`) only together with a real push sender.

**Section sub-headings inside the notification matrix (ROK-2311).** The rows are grouped, in this order, under
seven headings — Events / Your roster spot / Organizer / Games & groups / Lineups & polls / LFG / Other — declared
once in `NOTIFICATION_TYPE_GROUPS` (`components/profile/notification-type-meta.ts`); never re-order rows inline in the
section. Each group is a `<section aria-labelledby>` (role `region`, `data-testid="notif-group"`) with an
`<h3 className="text-[11px] font-semibold uppercase tracking-wider text-dim pt-3.5 pb-1">` heading, then the
unchanged rows in a `divide-y divide-edge-subtle border-t border-edge-subtle` list. The column header row stays
once at the top. A new notification type goes into the group it belongs to; a new heading needs a design ruling.
**Rows that offer fewer channels:** `IN_APP_ONLY_TYPES` (bell only, e.g. `lineup_lfg_offer`) and `DM_ONLY_TYPES`
(Discord only — no bell, e.g. `valheim_claim_suggestion`) feed `rowChannels(type, visibleChannels)`; a column
the row does not offer renders a `text-dim` "—" (`ChannelNotOffered`, `data-testid="notif-not-offered-<channel>"`,
sr-only "Not sent by <column label>", e.g. "Not sent by In-App")
in place of the switch so the columns stay aligned, and the caption is judged on the row's offered channels —
so an in-app-only row can never read "Discord DM only". The group, rows and cell live in
`components/profile/notification-matrix-rows.tsx` (`NotificationGroup`, `NotificationRow`, `ChannelNotOffered`);
`/dev/design-system` → Primitives mounts the real `NotificationGroup` (`notification-matrix-demo.tsx`).

**Deep link.** `/games/:id?action=notifications` opens the panel once the interest query has loaded and strips
`action` (with `notif`, in one functional `setSearchParams`).

**DON'T** hand-roll a popover, a toggle or a second bell; don't add `aria-pressed` to a trigger that opens a
panel; don't scroll to `#notif-<type>` on mount.

**Light / Dark** — tokens only, so it flips with the family and the fifteen themes. Not mounted on
`/dev/design-system`: it needs a query-backed game or group; verify it on a real game page and a seeded hub
in both families. Smoke: `scripts/smoke/game-notification-mute.smoke.spec.ts`.

---

## 5. Rendered reference

`/dev/design-system` (DEMO_MODE only) renders the swatches, the most-reached-for primitives in their
default / hover / disabled / loading / empty states, and the §4.1 DO-vs-DON'T side by side. It does not
mount `PluginBadge`, `InfiniteScrollSentinel`, `PullToRefresh`, `ConnectivityBanner`, `DiscordJoinBanner`
or `StartupGate` — §3.1 is the complete list. A scheme switcher covers all fifteen themes and a "Side by
side" toggle shows the light and dark families at once. Source: `web/src/dev/design-system/`; gating is
the shared dev-route pattern (`useSystemStatus()`, `null` while loading, `<Navigate />` when `demoMode !==
true`), registered in `lazy-routes.ts` + `app-routes.tsx`.

The ROK-1586 sections render the §4.13–4.19 patterns from the shipped maps and helpers, not copies:
*Semantic colour tokens* (`semantic-tokens-section.tsx` — solid / border / tint / text per token, and the
D-6 solid-button DO/DON'T), *Pattern — journey hero* (`hero-section.tsx`), *Pattern — week strip*
(`week-strip-section.tsx`) and *Pattern — group marks and legend* (`group-marks-section.tsx`). ROK-1774 adds
*Pattern — server-schedule layer* (`calendar-layer-section.tsx`, §4.22), which mounts the real band label and tick
in the grid's own DOM so `calendar-layers.css` applies. Check both families there before
changing any of them. ROK-1814 adds *Guild crest — HubCrest* (`crest-section.tsx`): upload / preset /
fallback at every size plus all 16 preset emblems and their credit line. *Crest picker — CrestPicker + SwatchRadios* (`crest-picker-section.tsx`, lazy) mounts a standalone
`SwatchRadios` and the picker's Emblem body on local state.

---

## 6. Known divergences

Found while reading the code for this document. Each is a candidate unification story — the Lead files
them; do not fix them as scope creep.

1. ~~**`CommonGroundFilters` vs `FilterPanel`**~~ (`components/lineups/CommonGroundFilters.tsx` vs
   `components/ui/filter-panel.tsx`) — **Resolved by ROK-1659:** the bespoke always-visible card is
   retired; Common Ground's three controls (min owners, players, co-op) moved into `FilterEntry` children
   behind the same Filters FAB (phone/tablet) / toolbar funnel (desktop) as `/games` (`/players` is not
   yet migrated — it still wires the lower-level `FilterPanelTrigger` / `FilterPanel` pair directly, shown
   at every width, §4.1). Common Ground has no genre control. The auto-seed hook (ROK-1255),
   restore/suppress (ROK-1400) and co-op dormancy moved across unchanged. The badge counts co-op only —
   min owners 2 and auto-seeded players are defaults and don't count.

2. ~~**Chip class strings duplicated across two files**~~ (`pages/games/library-filter-chips.tsx` vs
   `pages/games/lfg-filter-chip.tsx`) — **Resolved by ROK-1659:** both files were deleted when `/games`
   retired its chip rows for the Filters entry (§4.1), so no product page carries the duplicated
   `BASE_CLS` / `ON_CLS` / `OFF_CLS` any more. The geometry lives on only in the `/dev/design-system`
   gallery (§4.3); a future product adopter promotes it to `components/ui/filter-chip.tsx`.

3. ~~**`--color-accent` is referenced but never defined**~~ — **Resolved by ROK-1645.** Every call site
   was replaced rather than the token declared (operator ruling 2026-09-22: "accent" means nothing distinct
   from `success`): solid fills are `bg-emerald-600 hover:bg-emerald-500 text-white` (forced-white list; on light `#047857` / hover `#065f46`, ROK-1472),
   tints/text are `*-success`, focus rings `ring-success/80`. The same sweep removed the other undeclared
   utilities — `ring-primary`, `text-primary`, `bg-base`, `bg-bg`, `text-heading`, `bg-panel-hover`,
   `var(--color-border)`. `web/src/styles/undefined-tokens.guard.test.ts` now fails on any colour utility
   or `var(--color-*)` whose token is not declared in `index.css` `@theme` (78 hits before the fix).

4. ~~**Search input styling lives in three places**~~ — **Resolved by ROK-1646/1647.** `SearchInput`
   (`components/ui/search-input.tsx`) is the one search box: `ModalSearchInput` delegates to it and the
   Discover-tab, list-page, picker-modal and toolbar searches use it; game search is the shared `Combobox`.
   Common Ground's last hand-rolled box went with ROK-1659/1662 (`CommonGroundPanel.tsx` uses `SearchInput`).

5. **Empty states are ad-hoc** — `LineupEmptyState` for one surface, `ModalEmptyState` for modals, inline
   centred `<p>` elsewhere. *Suggested:* one `components/ui/empty-state.tsx` taking `{ title, action? }`.

6. **`InviteeList` row vs `NavChip`** — `nav-chip.tsx`'s header documents that `InviteeList` was
   deliberately left out (it is an `<li>`, not a link). Recorded so the next reviewer does not re-raise
   it: **intentional, not a divergence to fix.**

7. ~~**Semantic accents are untokenised**~~ — **Resolved by ROK-1586 PR A (#1305):**
   `--color-success` / `--color-warning` / `--color-danger` are declared in `@theme` and the shared light
   block (§2.1), guarded by `web/src/styles/semantic-tokens.guard.test.ts`, and used by the journey hero,
   week strip and week-cell marks. **What remains:** every other call site still spells the meaning as a raw
   `emerald` / `amber` / `red` hue and still leans on the per-hue overrides (`index.css:692-791`) — the
   repo-wide sweep is a report-only backlog item (`TECH-DEBT-BACKLOG.md`, 2026-09-22), not a story. The
   §6.3 `--color-accent` gap is resolved (ROK-1645).

8. **Dark tokens are root-only; light tokens cascade.** Light schemes declare their values on
   *unqualified* `[data-scheme=...]` selectors (`index.css:106`, `:199`, `:251`, `:303`, `:355`), which
   match a nested `<div data-scheme="sky">` as happily as `<html>`. The dark values live on `@theme`
   (`:32`) and `html` (`:96`) with no `[data-scheme="dark"]` block at all, so a scoped dark wrapper inside
   a light root inherits the LIGHT tokens. Nothing can preview dark in a scope — which is why
   `/dev/design-system` pins the ROOT to `default-dark` while its side-by-side view is on. *Suggested —
   its own story, NOT this spike:* a qualified `[data-scheme="dark"]` token block mirroring the light
   ones. It changes the live default theme, and appended at the end of `index.css` it would win the
   cascade over every earlier rule of specificity ≤ (0,1,0) that overrides those tokens for dark
   (including `html { --gt-* }` at `:96`) — so it needs a full Playwright pass plus a visual check in
   `default-dark` and `default-light`.

9. ~~**Two accent shades have no light-family override**~~ — **fixed (ROK-1586):** `text-amber-300`,
   `text-red-300`, `text-indigo-300` and `text-blue-300`/`-400` are now repainted beside the others at
   `:692-711`, and every repaint is measured on the surface, panel and its own `/10` tint by
   `raw-hue-light.guard.test.ts`.

10. **Solid accent fills keep their hue in both families; the primary fill steps darker on light.**
    The `bg-emerald-500` count badge and the other solid fills do not move, label forced white on light
    (`:840-848`). The primary `bg-emerald-600` fill is the one light step (operator ruling 2026-10-04,
    ROK-1472): emerald-700 `#047857` (5.48:1 under the white label; emerald-600 was 3.77:1) and, on an
    element that also carries `hover:bg-emerald-500` / `hover:bg-emerald-700`, an emerald-800 `#065f46`
    hover (7.68:1; the old emerald-500 hover was ~2.5:1), and on one that carries an `active:bg-*` class an
    emerald-900 `#064e3b` pressed fill (9.72:1, darker than rest and hover) — `:871-890`, guarded by
    `web/src/styles/primary-fill-light.guard.test.ts`. The `/10 /30 /50` alpha variants keep their own
    washes; quest-log's `!important` gold button wins over all of it. This is still why solid button fills
    were NOT tokenised by ROK-1586 (§2.2). A `Button brandColor` label is NOT forced white: it is white or
    `#0f172a` by contrast on every scheme (§4.11, `brand-fill-forced-white.guard.test.ts`). A solid `bg-success` / `bg-warning` / `bg-danger` status fill (the `/games` rating, Best Price, On Sale, owner and
    wishlist badges, `FilterCountBadge`, `JourneyHero`'s done check, the schedule view's today circle; no shipped
    `bg-danger` carries a label yet) keeps the same token fill in both families with a `text-white` label that
    `index.css:858-869` repaints with `--color-status-solid-label`: white on light (7.68 / 7.09 / 6.47:1), `#0f172a`
    on every dark scheme (7.04 / 8.31 / 6.45:1; white was 2.54 / 2.15 / 2.77:1) — TDB:2052, operator ruling
    2026-10-08, same guard. The token resolves from the nearest ancestor that sets it, so a scoped
    `data-scheme="light"` subtree under a dark root (the `/dev/design-system` side-by-side view) keeps white. Same fill in both families, white label on light, dark label on dark.

11. **The two overlay scrims disagree** — `Modal` `bg-black/60 backdrop-blur-sm` (`modal-frame.tsx:98`) vs
    `BottomSheet` `bg-black/50`, no blur (`bottom-sheet.tsx:105`). Neither has a light override, so both
    feel heavier on a white page. *Suggested:* one scrim constant.

12. ~~**Two image lightboxes**~~ — resolved ROK-2344: `ScreenshotGallery` now renders through the Modal / BottomSheet pair. Was: `components/games/ScreenshotGallery.tsx:42-60` is a hand-built fixed overlay
    (Escape only, no focus trap, §4.4 DON'T); the hub Gallery (§4.29, ROK-1942) is the `Modal` / `BottomSheet`
    pair. *Suggested:* move the game-detail screenshots onto the §4.29 viewer.

---

## 7. Approved design references

The operator approves designs as claude.ai artifacts (prototype sheets) before the implementing stories
are filed. This is the index — an agent implementing any of these surfaces implements the approved
target, it does not redesign it. Local copies under `planning-artifacts/` (gitignored, on the operator's
machine) mirror the artifacts; `grep -rl "<distinctive phrase>" planning-artifacts/design-*` before calling
a reference unreachable. Add a row when the operator approves a new sheet; strike a row only when the
surface it describes is retired.

| # | Design (approved) | Artifact | Local copy | Implemented by | Still open |
|---|---|---|---|---|---|
| 1 | **Hero sheet v8** (2026-09-16) — H1-b `JourneyHero` on every phase (headline row + participants chip, progress line replaces the ribbon, `manage` slot), Manage sheet on phones / dropdown on desktop, link-glyph share, week strip two-tone bars + purple busy cap, purple busy cells + label grammar, Profile → Game Time drawer in place, hours 6 AM → 5 AM with ▴ earlier / ▾ later, tablets < 1024px on the phone layouts | https://claude.ai/artifact/Cv3kCM2bqkpdhDwiugRxRV | `design-poll-hero-second-pass-2026-09-16.html` | ROK-1584 + ROK-1583 (phone round, PR #1243), ROK-1585 (desktop round, PR #1245), ROK-1586 (semantic tokens PR #1305; patterns §4.13–4.20 of this doc) | — (shipped deviations from the sheet are noted in §4.13 and §4.17) |
| 2 | **Poll drawer one-view** (2026-09-16, v4) — one game-time check drawer with no stepper; "Find a better time" on phones = the one-day editor in group mode (counts right-aligned, "You" outline, tap to suggest, week strip = the group); More drawer → Game Time | https://claude.ai/artifact/Y8Nn7V4ZPiF5CHQxmzmnD9 | `design-poll-drawer-one-view-2026-09-16.html` | ROK-1579 (frame 1, PR #1238), ROK-1580 (frame 2, PR #1239), ROK-1583/1584 (frame 3, PR #1243), ROK-1587 (existing slots on the phone day view, PR #1250) | — |
| 3 | **Phone game-time editor, Option A** (2026-09-14) — one day per screen with ‹ › + swipe, block editor filling the sheet, 7-column week strip as the day picker, full-width "Same as last week", inline "I'm away…", sticky Save/Skip. Rejected: day-chip tabs, copy-to-weekdays, the 3-day window | https://claude.ai/artifact/PRCNFBYTvYkrnWy3gEpfrK | memory `reference_game_time_mobile_design` | ROK-1574 (PR #1230) | — |
| 4 | **Game-time block editor** (ROK-1426) — blocks with drag handles instead of painted cells, on the profile grid and the widget | https://claude.ai/code/artifact/1cf14459-5746-4b78-b234-e85429b1af0f | memory `reference_game_time_mobile_design` | ROK-1426 (PR #1053) | The **group availability heatmap** (`GameTimeGrid` + `heatmapOverlay`, painted cells) is NOT this design and is **retired — ROK-1588** (PR #1250, `e96c026b3`): `features/heatmap/` and `heatmapOverlay` are gone; desktop "Find a better time" and Reschedule use the week-columns view (§4.16, §4.19). `computeHeatmapBg` (`grid-cell.utils.ts:67`) **deliberately survives** as the fill helper — `GroupWeekCell`, `GroupDayView`, `GroupWeekLegend`, `PhoneGroupAvailability` paint with it (an alpha that encodes data, §2.2 exemption). Do not re-file it as dead code. |
| 5 | **Cycle 4 Unify** — simplified lineup flow wireframes | `/dev/wireframes/simplify` (DEMO_MODE; sources `web/src/dev/simplify-wireframes/*`) + Figma `ROK-929 Community Lineup Prototypes` | memory `reference_cycle_4_unify_design` | the Cycle 4 stories (ROK-1300 family) | — |
| 6 | **Embed system** + **Looking For Group** sheets (2026-09-01) — one grammar for every bot embed; async LFG matchmaking | (text extracts) | `design-embed-system-2026-09-01.txt`, `design-lfg-system-2026-09-01.txt` | ROK-1450 epic (LFG), embed stories | ROK-1571/1572/1573 (LFG follow-ups) |
| 7 | **Find a better time, second round** — ROK-1587 (three overlays in one phone row: You outline, Suggested block, slot chips), ROK-1588 (desktop week-columns replacement for the painted heatmap, in the day-view language) | — | — | ROK-1587 + ROK-1588 (PR #1250) | — |
| 8 | **Funnel filter standard** (2026-09-23, v3) — desktop toolbar `FilterPanelTrigger` + inline `FilterPanel`; phone/tablet (<1024px) neutral Filters FAB + `BottomSheet`, badge = active filters; `/games` chip rows + genre sheet retire, Common Ground's bespoke card retires, Calendar's sidebar chip + modal retire; a page's create FAB + Filters FAB stack per §4.1 | https://claude.ai/artifact/3fhB1i3QCDmhJQRbYu8JTZ | `planning-artifacts/specs/ROK-1659.md` | ROK-1659 (`/games`, Common Ground) + ROK-1662 (Calendar) | — |

Rules that came out of these rounds (operator, 2026-09-16): prototype before actioning a design change;
only decisions ship (prune losing candidates from `web/src/dev/**`); a shared component (`JourneyHero`)
carries the same language on every mount, phone and desktop; iPads use the phone layouts.


### 4.24 Onboarding prompt + setup checklist (hub, ROK-1830 S5b)

Two dismissible prompts carry hub discovery (D11-B). Both are made of inventory pieces, and the dismissal is
**server-side per user** (`GET|POST|DELETE /guilds/onboarding`, `useHubOnboarding`) rather than `localStorage`,
so it follows the viewer to a second device.

**DO — the prompt card** (`components/hub/onboarding/get-your-guild-card.tsx`, `data-testid="get-your-guild-card"`):
the §4.2 panel surface (`rounded-xl border border-edge bg-panel p-4`) as a `<section aria-labelledby>`, a
`text-lg font-semibold text-foreground` heading, one `text-sm text-secondary` line, an icon-only
`Button variant="ghost" size="sm" iconOnly` × top-right, then an action row: a `Button variant="primary"`
"How to import" / "Hide steps" toggle (`aria-expanded`) that reveals the game module's `text-sm text-muted`
how-to **in place** — the panel is rendered **after** the action row with a stable `id` the toggle points
`aria-controls` at — a `Button variant="ghost"` "Not now" (the prototype's tertiary way out), and a closing `text-xs text-dim`
"Shown once, to signed-in players who are not in a guild yet." (ROK-1840, S0 prototype). The × and
"Not now" are the SAME server-side dismissal — there is no session-only hide — so the × takes the prototype's own label **"Dismiss: don't show this again"** and the ghost button reads **"Not now"**
as its `aria-label` too: one action must not carry two names implying different durations. Either one
flashes ONE `toast.success` (§4.8) — "Got it. We won't show this again." — from a single handler, in step
with the optimistic hide. No module how-to,
no toggle.
A failed dismiss rolls the card back and says so in a `role="alert"` `text-danger` line — never a silent hide.

**DO — the setup checklist** (`components/hub/onboarding/setup-checklist.tsx`): a §4.2 `WidgetCard` in the
Overview bento (`order: 5`, `span: 1` — the card carries its own `md:col-span-2`, so a dismissed or finished
editor leaves no empty grid cell) titled **`Set up <hub name>`**, header action `Button variant="ghost"
size="sm"` "Hide checklist", then a progress row — the shipped `GuildMeter` (`role="meter"`, §3.2)
filling the width beside an `N of M done` count — then one `<li>` per step, and a closing
`text-xs text-dim` "Only editors see this. Hiding it is saved to your account." (ROK-1840, S0 prototype).
A step row is a 24px round mark — `border-success/40 bg-success/10 text-success` with a `✓` when done,
`border-edge-strong text-muted` when not — a two-line label block (`text-sm font-medium`, dimmed to
`text-muted` once done, over a `text-xs text-muted` description), an `sr-only` "not done yet" on open rows only
(a done row's visible "Done" chip already says it), and a
right-aligned action, with rows separated by `border-b border-edge-subtle`. The action is a verb, never
"Open": `buttonClass({ variant: 'secondary', size: 'sm' })` on an `<a href="#tab">` for a step that lives in
another tab (ROK-1599), a `Button variant="secondary" size="sm"` for one that opens an overlay, and a
`text-xs text-success` "Done" once ticked. A **blocked** step has no action cell at all: its reason is a
`text-xs text-dim` line that wraps **under the label**, inside the same block as the description. It must
not live in the action cell — that cell is `shrink-0`, so a sentence-length reason keeps its max-content
width (469px measured against a 375px viewport) and runs off the card on a phone (ROK-1840).
**DON'T** hide a blocked step — list it with its reason. It counts in the `N of M done` total (ROK-1891
ruling 2026-10-23: `M` is the rows listed, so a fresh server hub reads "0 of 6" above six rows) but never in
"complete" — the card removes itself once every actionable step is done, or a blocked row would pin it open.

**DON'T** derive "done" from stored progress. Each step reads the live page data (`useGuildProfile`,
`useGuildDiscord`, the module's mod sources), so undoing the edit puts the step back; the whole card removes
itself once every actionable step is done.

### 4.25 Map viewport (pannable/zoomable layered image, ROK-1837)

The Valheim Map tab is the first surface that pans and zooms an image. Build any later one (another game's
map, a floor plan, a large screenshot) from the same `plugins/valheim/map/` pieces (§3.2) — or lift them into
`components/` when a second consumer appears — rather than adding a gesture library or a second viewport.

**DO — scope `touch-action` to the map.** `touch-action: none` sits on the `MapViewport` element only (the
hook's `style`), so one-finger drags and pinches on the map are ours and the rest of the page scrolls and
zooms natively. Never set it on `body`, the tab panel or a wrapper.

**DO — open framed on what the viewer has explored (ROK-2028).** Pass `MapViewport` a `frame` (the explored
box) so the map opens with the explored area filling the view, not a small cluster in a dark world; Fit returns
to that framing. Pickers and the Filters funnel share one toolbar row above the map — no orphan row.

**DO — one transform for every layer.** Base image, fog and pins live in texture-pixel space inside the one
transformed layer; position pins with `worldToScreen` and counter-scale them (`scale(1/zoom)`) so they keep
their size. Never compute per-layer screen positions — they drift apart at high zoom.

**DO — fog from the theme.** The fog mask is painted in the computed `--color-backdrop` (`useThemeFogRgb`,
re-read on scheme change): unexplored fully opaque (alpha 1 — no terrain shows through), the shared/cartography-only area at partial alpha, explored
clear. No literal colour, no `bg-black/…` overlay — fifteen themes remap the backdrop. The fog is not the only
guard: the base-map bytes are masked server-side per viewer (unexplored texels are `rgba(0,0,0,0)`), so never ship a
full-terrain image and rely on the fog to hide it (ROK-1949).

**DO — 44px controls on the map, labelled.** Zoom in / Zoom out / Fit map are `Button iconOnly size="sm"
className="min-h-11"` with `aria-label`s; layer toggles are inventory `Switch`es in `SwitchRow`s
(`min-h-11`), inline at ≥1024px and in a `BottomSheet` titled "Layers" below (§4.4). Pins are real buttons
with accessible names; a tap opens the label, Escape closes it.

**DO — let the caller size the frame.** The viewport fills its parent (`absolute inset-0`); the parent sets
the height (`h-[calc(100dvh-12rem)]` on phones, `lg:h-[min(70dvh,720px)]`) and `overflow-hidden`.

**DO — filter the pins from the map's toolbar, not from a layer switch (ROK-1943).** The pin filter is a
§4.1 `FilterEntry` (trigger in the map toolbar ≥1024px, `BottomSheet` below) whose body uses inventory
primitives only: a `flex-wrap` row of `FilterChip`s for the pin types (§4.3), a segmented `RadioGroup` for
whose pins, `SearchInput` for labels and a `Checkbox` for the crossed-out toggle (§4.11). Never a bespoke
chip row on the map surface itself.

**DON'T** read pixel positions in tests — assert the texture stack's `data-zoom` (scale, 2dp) before/after
a command, and count pins by role (T9).

### 4.26 Rich-text (Markdown) composing (ROK-1868)

**DO** — compose formatted multi-paragraph text with `LazyMarkdownEditor` inside a `Field`, and render it
with `MarkdownBlock`; both use `MD_CLASSES`, so the composer looks like the post.

- **Subset only:** paragraphs, line breaks, bold, italic, ~~strike~~, `code`, safe links, flat bullet and
  numbered lists, and `#`/`##`/`###` headings (ROK-1898). No `####`+, quotes, code blocks, images, tables,
  underline or colour — the editor has no extension for them and `MarkdownBlock` shows such syntax as literal text.
- **Headings are card-sized** (ROK-1898): a post body lives inside a card on a page that owns its `h1`/`h2`,
  so `#`/`##`/`###` render as `h3`/`h4`/`h5` (`MD_HEADING_TAG`) in BOTH the editor and `MarkdownBlock`, sized
  `text-lg` / `text-base` semibold `text-foreground` and `text-sm` semibold uppercase `text-muted`
  (`MD_CLASSES.h1–h3`). A heading is one line (no line break inside it); `- # x` in a list stays literal.
  Typing `# ` / `## ` / `### ` at a paragraph start converts it; a paragraph line that merely *reads* `# x`
  is saved escaped (`\# x`) so it never turns into a heading on the card.
- **Legacy bodies** (migration 0246 backfill, raw HTML possible): the editor emits its saved form once on
  load (`<b>` → `\<b>`), so what the author sees is exactly what saves and an untouched save passes the
  contract's HTML check.
- **Toolbar** (§3.1): one Tab stop, arrow keys between buttons, `aria-pressed` follows the selection, TipTap
  default shortcuts (Mod-B/I/E, Mod-Shift-S/8/7, Mod-Alt-1/2/3 for Heading 1–3 — the `H1`/`H2`/`H3` buttons
  after the lists toggle a heading back to a paragraph) plus Mod-K for the link row. Tab leaves the editor.
- **Link row, not a popover:** opens under the toolbar; a bare host gains `https://`; anything failing
  `isSafeMarkdownHref` shows the contract's "Links must start with https://…" field error.
- **Lazy rule:** the TipTap chunk (~139 KB gz) is never in the initial load or a route chunk. Import only
  `LazyMarkdownEditor` (the guard test enforces it); a failed chunk falls back to `Textarea showCount`.
- **Length = markdown source length** (`CharCounter`), the same number the API validates.
- **Paste** keeps the subset: HTML `h1`–`h3` become headings of that level, `h4`–`h6`/quotes become paragraphs, images/tables/underline drop, nested
  lists flatten, unsafe hrefs drop.
- **Phone (< 1024px, §4.18):** the toolbar is one horizontally-scrolling row (never wraps under the iOS
  keyboard); content stays `text-base` (no zoom); the composer stays inline, not in a sheet.

**DON'T** — import `@tiptap/*` or `markdown-editor` outside `ui/markdown/**`, hand-roll a toolbar, or use
`MarkdownText` (one line, inline only) for multi-paragraph bodies. Rendered: `/dev/design-system` → Forms
(lazy `MarkdownBlock` + editor demos, both families).

### 4.27 Plugin hub widgets (game-scoped Overview cards, ROK-1909)

A plugin that does **not** own a hub kind adds a card to the hub Overview of every hub of its game through
`PluginHandle.registerHubWidget` (`web/src/plugins/hub-game-widgets.ts`): `{ id, title, games, kinds?,
order, span?, audience, chrome?, component, action?, useVisible? }`. Core draws the chrome
(`web/src/components/hub/hub-widget-cells.tsx` + `hub-game-widget-card.tsx`), so a widget body never
renders its own card or heading.

- **Chrome.** The §4.2 `WidgetCard` (id `hub-widget-<pluginSlug>-<id>`, heading = `title`, `action` in the
  header slot) around a `Suspense` whose fallback is a `h-24 animate-pulse rounded-md bg-panel` skeleton.
  The body is `lazy` (keeps plugin `register.ts` files and the app entry light).
  `chrome: 'none'` (ROK-1933) skips the `WidgetCard` for a body that is itself one framed landmark — the
  WoW: Forever claim banner, a §4.7 instruction callout with its own `section` and heading. Core keeps the cell id,
  span, Suspense and both boundaries; `title` is then unused on screen. Use it only for a callout, never to
  draw a bespoke card.
- **Containment.** An error boundary inside the card swaps a throwing body for a `role="alert"` `text-sm
  text-muted` "Couldn't load this widget."; a second one around the cell drops the card if `useVisible`
  or the header action throws. The rest of the Overview always renders. Each cell is keyed by the hub's guild id,
  so moving to another hub resets both boundaries and the Suspense.
- **Gating.** Plugin active **and** `games` contains `page.guild.gameSlug` **and** `kinds` (default: every
  kind) contains the hub's kind **and** `audience` allows the viewer (`everyone`; `members` = not a visitor;
  `editors` = `viewer.canEdit`) **and** `useVisible` (a hook; use it to self-hide with no data) is true.
  The gate runs before mount: a widget the viewer may not see never loads its lazy body or calls `useVisible`.
  **Audience is a client-side display filter; members-only data endpoints MUST also enforce access
  server-side.**
- **Layout.** Merged into the bento by `order` with the core cells (10/20/30/40/70) and the module's
  `overviewWidgets`, then re-ordered / hidden / added per hub by the leader's saved `widgetPrefs` (ROK-1918, §4.28). `span` 1/2/3 at ≥1024px; 3 clamps to 2
  at ≥768px; phone is one column. A hidden widget renders nothing, so it leaves no empty grid item.
  From 768px the bento is masonry-packed (§4.31, ROK-2043): a short card no longer leaves a row-tall hole.

**DO** — use `registerHubWidget` for a game-specific glanceable card (≤ ~8 rows or one chart) with an
`action` that links to the full view. Keep kind-structural cards (role composition, recent arrivals) in the
owning `HubModule.overviewWidgets`.

**Adopters.** WoW: Forever (`web/src/plugins/wow/hub-widgets/claim-banner.register.ts`): the staff non-member
claim banner (`chrome: 'none'`, order 5, ROK-2151 — a §4.7 neutral callout opening the join gate's roster claim
modal; × dismisses for the browser session). Valheim (`web/src/plugins/valheim/register.ts`): **Deaths** (ROK-1930, order 45 — after the core cards): a ranked `<ol>` of at most 8 rows, each a
name + `tabular-nums` count line over a §3.2 `GuildMeter` scaled to the top row. ROK-2029: when the row has a
target, the **name** and the **count + `MapPinIcon`** are two separate 44px `Link`s (`hover:underline`, distinct
accessible names — "Open <name>'s character page" / "Show <name>'s N deaths on the map"), never one row-wide link;
plain text when not. A "Show all" header `action`, and a `text-xs text-muted` footnote ("Counted
since <date>", viewer timezone). ROK-1931: a death comes from the server log, a Discord death message or the mod's own report (which
alone carries a position); a mod-reported death with no player pin nearby draws as a synthetic Death pin labelled
"Death · 2 Nov 21:14" (viewer timezone), and the character page header adds a `text-xs text-muted` "Deaths (all
worlds): N" line from the game's lifetime stat. Copy this shape for any future ranked-count widget; `useVisible` hides it when
the list is empty or the members-only route answers 404. **Gallery** (ROK-1942, order 47, span 2): the body is
CORE (`components/hub/gallery/`, §4.29) and registered by the built-in Core plugin (ROK-1969; offered on Valheim hubs until ROK-1965); `useVisible` shows it to every hub
member, empty too (ROK-1965 D15: "No pictures yet. Add the first one." so someone can add the first picture); a visitor's
404 hides it.
**Latest threads** (`forum-latest`, ROK-1175, Core, order 16, span 1, `members`, on by default): up to
`HUB_FORUM_LATEST_LIMIT` rows (title + §4.3 `success` Pinned pill, `text-xs text-muted` "N replies · 2 h ago"), each a
router link to `?thread=<id>#forum`, and the `JumpLink` header action "Open the Forum". `useVisible` hides it from
visitors (the forum routes 403 them) and while the hub has no threads; §4.5 `QuietEmpty` / §4.6 skeleton. It is the
Overview face of core's **Forum** tab (`#forum`, core band after Posts, members + staff only — a staff viewer's ladder
role is `leader`): §4.2 `StretchedAction` rows, a `Button` + phone `FAB` "New thread" (the FAB primitive's 768px split),
§4.26 `LazyMarkdownEditor` bodies with a `Field` + `Input` + `CharCounter` title (120), `DiscardChangesConfirm` on
leaving a draft, a "⋯" §4.11 `ActionMenuList` (dropdown ≥1024px, `BottomSheet` below; rows from the server's `can`
flags) and a §4.4 delete confirm. No new pattern.
**Achievement race** + **Playtime** (ROK-1953, Core, orders 50 / 52, span 1 each, `members`): the bodies are CORE
(`components/hub/steam-stats/`), registered by Core with `games` omitted (every game) on `game_community` +
`game_server` hubs; ONE query (`['hub-steam-stats', guildId]`, `GET /hubs/:guildId/steam-stats`) feeds both
cards and both `useVisible` probes, which hide the pair on the route's 404 or `{ available: false }` (the game's
Steam app id is not enabled), and hide the race alone when the game has no achievements. Both reuse the Deaths
ranked-row shape (avatar h-6 · name · `tabular-nums` value over a `GuildMeter`), the §4.6 three `h-11` pulse rows
while loading, the §4.5 sentence when nobody has linked Steam, and a per-viewer line under the list (unlinked →
`Button secondary sm` "Link Steam"; private → `text-sm text-warning`; pending → `text-sm text-muted`). Text only —
no Steam icons in v1. **New pattern: the masked hidden-achievement row** — nothing in the inventory shows a
redacted item. A hidden achievement the viewer has not earned arrives masked from the server (no name, api name
or description on the wire) and renders as `LockClosedIcon` (`aria-hidden`) + `text-sm italic text-muted`
"Hidden achievement" + its rarity % (`text-xs text-muted`); the row's accessible text is "<member>: Hidden
achievement, 3.2% of players"; no `title`/tooltip. Rare (< 10%) unlocks carry a neutral `StatusChip` "Rare".
Copy this row for any other redacted item; never mask client-side. Rendered: `/dev/design-system#hub-widgets`
(seeded "Achievement race" + "Playtime" cells).

WoW: Forever (`web/src/plugins/wow/hub-widgets/`, registered in `wow/register.ts`, `wow_guild` hubs whose
`gameSlug` is `world-of-warcraft-forever`; ROK-1905): **Class breakdown** (`forever-class-breakdown`, order 45,
ROK-1921) — one 44px disclosure `Button` row per class (class icon + name + a `tone="neutral"` `GuildMeter` +
count) that expands its roster names; **Level progression** (`forever-level-progression`, order 46, span 2,
ROK-1921) — the §4.30 CSS histogram + median / highest / at-cap `dl` + top-5 names, "See all" `action`;
**Roles** (`forever-roles`, order 47, ROK-1922) — dungeon / raid role counts with `ROLE_META` colours;
**Dungeon quests** (`forever-dungeon-quests`, order 48, span 2, ROK-1924) — a signup × quest `StatusChip`
matrix at ≥768px and a per-signup list below, next 3 content events, "See all" `action`; **Suggested groups**
(`forever-suggested-groups`, order 43, span 2, ROK-2212) — the best group of five for each of 3 dungeons as §4.2 inner
cards (`SuggestedGroupCard`, `web/src/plugins/wow/hub/suggested-groups/`): dungeon name + a neutral `StatusChip` level
span, a `text-xs text-muted` "Levels x–y · N shared quests" line, 5 member rows (role as text — a visible "T"/"H"/"D" +
sr-only "Tank" in the widget's `compact` list at every width; the planner section's `wide` layout turns the rows into a
5-column grid of `bg-surface` mini-cells from 1024px with an uppercase `text-dim` "TANK" above the name; never
`sr-only lg:not-sr-only`, which index.css's unlayered `.sr-only` beats — an `aria-hidden` `--color-class-*` dot, the
name `truncate` in a `min-w-0 flex-wrap` cell that drops the neutral "Unclaimed" chip under a long name, a `shrink-0`
`tabular-nums` level), then Schedule (primary `buttonClass` link + `text-xs text-muted` "Invites N of 5"), Poll (the
shared `CreatePollModal` locked to the hub's game, hub-tagged, members pre-filled via `initialMemberUserIds`) and
"Open in planner →" (right-aligned from 1024px) — full-width stacked below 1024px, where Schedule and Poll first open
the `SuggestedGroupConfirm` sheet (§3.2), Schedule + Poll hidden from
visitors; three widget cards per row from 1280px, one group per row in the planner section; the card self-hides (`useVisible`)
while loading, on error and when empty; `CardFootnote` pool counts, "See all" to `#dungeon-planner`, where a
"Suggested groups" section under the planner lists every group (≤10 per dungeon) behind a `Select` dungeon filter,
with §4.6 `h-11` pulse rows, §4.5 `QuietEmpty` error / empty, and Open in planner loads the group into the planner in
place. Accessible names lead with the visible label ("Open in planner: Shadowfang Keep group"); when a dungeon lists
more than one group each card and its actions add "group N of M" so they stay distinct. A Poll is tagged to the guild
hub, whose Events tab lists it (`HubPollsSection` via the Blizzard module's `eventsLead`) — no new pattern; **Recent dings**
(`forever-recent-dings`, order 49, ROK-1919) — a `divide-edge` list of 44px rows (`CharacterLink` name · `text-muted`
"hit 41" · a `text-xs text-dim` `<time>` in the shared `syncedAgo` wording, `title` "Seen in the roster export at …"
because the real ding time is unknown), its own `useRecentDings` query, a quiet empty line + re-export hint, every
hub viewer — no new pattern; **Guild professions**
(`forever-professions`, order 85, ROK-1923) — 44px disclosure rows per profession; **Who's saved**
(`forever-whos-saved`, order 86, ROK-1914) — the same 44px disclosure row per `(instance, difficulty)` save (name +
"N saved" / difficulty · `formatResetIn` "Resets in …") that expands `CharacterLink` + `font-mono` `killed/total`
(`text-success` when cleared), one `useNowTick` clock dropping expired saves, a quiet empty line and a `text-xs
text-dim` "Based on N members' addon exports" line instead of `FreshnessFooter` — no new pattern. **Last seen**
(`forever-last-seen`, order 87, ROK-1916) — presence at the last LedgerLink export, never "online now": a `text-3xl`
"N online at last export" headline + `text-xs text-dim` "of M members in the export", "Online at last export" (≤5
44px rows, an `aria-hidden` `h-2 w-2 rounded-full bg-success` dot + `CharacterLink`, then "+N more") and "Longest away"
(≤5 44px rows, `text-muted` "34 d" / "today" with a "Last online N days before the export" `title`), the quiet §4.5
no-export state, `MembersSeeAll` action and the shared `FreshnessFooter` — no new pattern. **Gear readiness**
(`forever-gear-readiness`, order 88, ROK-1915) — linked level-60 mains only: the §4.30 histogram over item-level ranges
(`<45` … `65+`, `aria-label` "Item level 50–54: 4 mains") + a `text-xs text-muted` "Median N · floor F · N levelling
mains not counted" line, then two collapsed 44px disclosures over a `border-edge` rule — "Below floor (55)" (`CharacterLink`
· `tabular-nums` ilvl, "+N more") and "N of M checked mains" missing enchants (`CharacterLink` · slot names "Feet, Wrist") —
a `text-xs text-muted` "N unknown — re-export from LedgerLink to check enchants." line for schema-1 exports, the quiet §4.5
"No gear yet — …" state, `MembersSeeAll` action and the shared `FreshnessFooter` — no new pattern. **Raid progress**
(`forever-raid-progress`, order 89, span 2, ROK-1917) — from LedgerLink raid-export boss pulls: a `text-3xl` "N bosses
killed" headline + `text-xs text-dim` "from M pulls in LedgerLink raid exports", then a `divide-edge` list of 44px boss
rows in the API's order (name + a `border-edge` `text-[11px] text-dim` difficulty pill only when the encounter appears at
two difficulties · `text-muted` "First kill Nov 6" / `text-dim` "Not killed yet" · kills with a `text-success` count when
non-zero · wipes; four columns ≥640px, first-kill line and counts stacked below), the first 8 shown and a 44px
`Button bare` "N more bosses ▾" disclosure for the rest, the quiet §4.5 "No raid pulls yet — …" state, `EventsSeeAll`
action (no per-boss link) and the shared `FreshnessFooter` dated by the latest pull — no new pattern. **Ready for next run**
(`forever-ready-check`, order 44, span 2, ROK-1926) — the next content event's header (title `Link` to the event +
`<time>`), a `text-xs text-muted` requirements line ("Level 60+ · item level 55+ · not saved to Molten Core") and a
✓ / ✗ / ? summary of `StatusChip`s, then one row per signup: a Character / Level / Quests / Saved / Item level / Ready
table at ≥768px (labelled mini chips in a `divide-edge` list below), not ready first, 10 shown then a 44px "N more"
disclosure. Chips are `success` ✓, `warning` ✗ (the quest and lockout fails are amber too, never `danger`) and `neutral`
? — **unknown is never red**; an n/a check is a `text-dim` "—"; every chip carries a `title`. Members + staff only
(`useVisible`, like Dungeon quests); the Dungeon-quests matrix idiom + `StatusChip` + §4.5/§4.6 states — no new pattern. **Guild message**
(`forever-guild-text`, order 12, span 1, ROK-2136) — the guild Message of the Day then Guild Information as plain
text (`text-sm text-foreground whitespace-pre-wrap break-words`, never Markdown), each set field with the labelled
`CopyButton` "Copy for in-game" (§3.1 `label`) that copies the stored text verbatim and a `text-xs text-dim`
"Updated … by …" line. Editors get a ghost "Edit" header action (the empty card shows the quiet §4.5 "Add guild text"
hint instead) opening the session-note editor idiom — `Modal` ≥1024px / `BottomSheet` below, `useDirtyCloseGuard`, the
§4.7 409 "Load their version" banner — with two `Field`-wrapped `Textarea showCount` capped at the in-game 255 / 499,
a `text-xs text-warning` line per character the game may not show (`|`, emoji, a MOTD line break; never blocking), a
field error that blocks Save on control characters, and a neutral §4.7 paste-instruction callout. `audience: 'members'`:
editors always see the card, members once a field is set — no new pattern beyond `CopyButton`'s `label`. **Attunements**
(`forever-attunements`, order 90, ROK-1927) — one 44px row per attunement group (faction variants merged): instance
name, `done/total` with an sr-only "attuned", a `GuildMeter`, and a `text-xs text-muted` "N in progress · N without
data" line; untracked groups greyed "Not tracked yet — <reason>" and left out of the counts; the §4.5 "Attunement data
for Forever isn't verified yet." / "Nobody has shared quest data yet — …" states and the shared `FreshnessFooter`. The
ghost "See who" header action opens ONE per-member detail — `Modal max-w-2xl` ≥1024px / `BottomSheet 85vh` below — with
a `FilterChip` group (one pressed per attunement), rows sorted Attuned → In progress → Not started → No data, a
Name / Status / Steps / Next step table at ≥768px (a `divide-edge` list below), `StatusChip` states (`success` Attuned,
`warning` In progress, `neutral` Not started / No data / "Not claimed" — **no data is never red**), a claimed name a
`Link` to `/characters/:id#quests`, and the Ready-for-next-run "N more" disclosure — no new pattern. The roster cards share
one `useRosterInsights` query and the `FreshnessFooter` ("via LedgerLink · as of 3 days ago"); Class breakdown and
Level progression also share `RosterWidgetShell` (loading / error / mains-only toggle).
Professions, Who's saved, Last seen, Gear readiness, Raid progress, Dungeon quests and Attunements are members + staff: `audience: 'everyone'` with a `useVisible` probe (the
professions / lockouts / lastSeen / gear / raidProgress / attunements payload key / `viewer.role !== 'visitor' || isOperatorOrAdmin(user)`), because `members` would hide
them from non-member staff whom the API lets in.

Baldur's Gate 3 (`web/src/plugins/bg3/register.ts`, `game_community` hubs of `baldurs-gate-3`; ROK-1958, all
`audience: 'everyone'` + a members-or-staff `useVisible` probe, because the api lets non-member staff read):
**Where we are** (`where-we-are`, order 35, span 1) — area, the latest save's screenshot (core `useHubMediaImageUrl`,
the 16:9 slot appears only once the bytes load) and "Saved 2 h ago by <uploader>"; **Party** (`party`, order 36, span 2) — a
2-column grid (1 on phone) of **BG3 party slot tiles** over the **party coverage strip**, XP per member on a
§3.2 `GuildMeter`, the D-10 empty states whose buttons open the Campaign tab's start dialog / add-saves sheet,
and a "Campaign ›" `action`; **Session history** (`session-history`, order 46, span 2) — the **session timeline
rail**, at most 5 rows, "Show all" `action` → the **Campaign** game tab (order 40), whose History section pages
the full list with a `Button secondary` "Show more". Three new patterns, all tokens only:
**New pattern: BG3 party slot tile** — a `rounded-lg border-edge bg-panel` cell: race + class line, level,
origin, an XP `GuildMeter`, and a claim footer ("That's me" / "You" + "Not me" / claimant + a × for
hosts/editors); no inventory tile shows a game character without a portrait and with a claim control.
**New pattern: party coverage strip** — a `ul` of read-only `StatusChip`s (healer / arcane / tank / face):
`success` + an `aria-hidden` ✓ = covered, `neutral` = a gap, plus an sr-only state word; never colour alone.
**New pattern: session timeline rail** — an `<ol className="ml-1.5 border-l-2 border-edge pl-4">` with one
dot per row (`bg-edge-strong`, the latest `bg-success`): date, time range + duration, save count, level change
and up to 3 neutral area `StatusChip`s + "+N"; `ActivityTimeline` is bound to lineup/event entities and its own
query. Rendered: `/dev/design-system#hub-widgets` ("Party (BG3)" + "Session history (BG3)" cells).

**DON'T** — wrap the body in your own `Card`/`WidgetCard`, re-derive visitor/member/editor inside the body
(declare `audience`), or eager-import the body from `register.ts`. Rendered: `/dev/design-system#hub-widgets`
(`web/src/dev/design-system/hub-widgets-section.tsx`, demo lazy-loaded from `hub-widgets-demo.tsx`) — sample widgets through the real `gameWidgetCells`
in the ready, skeleton and contained-error states; live on the hub Overview (`/guilds/:id`).

**Game tabs (sibling, ROK-1912).** A whole-view feature (a map, a planner, a character list) is a tab, not a
widget: `PluginHandle.registerHubGameTab(gameSlugs, tab)` (`web/src/plugins/hub-game-tabs.ts`) adds a `HubTab`
to the module band of every hub kind whose `page.guild.gameSlug` is in `gameSlugs`, while the registering
plugin is active (the tab's own `visible` still applies). Core merges them into the module band together
with the kind module's tabs, sorted by `order` across both (`hubModuleTabs` in
`web/src/components/hub/hub-tabs.ts`), with the usual `#<id>` hash routing; a gated-out tab never renders. A
game tab whose id a core or module tab (or an earlier game tab) already uses is dropped with a dev warning.
A tab that needs a server block gates itself with `visible: ({ page }) => page.server !== undefined`. Pelican's `registerServerHubGameTab` is a deprecated alias. Valheim's
Characters / Map / Materials / Planner use it. No visual change, so there is no `/dev/design-system` demo; the
tab row is the §4 `TabRow`.

**Plugin card — Adds to hubs + Setup checklist (ROK-1969).** Each card on Admin › Plugins
(`web/src/pages/admin/plugins/PluginCard.tsx`, `data-testid="plugin-card-<slug>"`) renders what the plugin's
manifest (`PluginInfoDto.hub`) declares, never hand-written copy. **Adds to hubs**
(`plugin-hub-contributions.tsx`): an `h4` "Adds to hubs" over up to three `<ul aria-label>` lists — Widgets
(title + `text-xs text-muted` description), Tabs (planned tabs omitted), Hub behaviours — `text-sm text-secondary`
rows under the card's `text-xs font-medium text-dim uppercase tracking-wider` section label; a plugin that adds
nothing renders nothing. A built-in plugin (Core) gets a `StatusChip tone="success"` "Always on" instead of the
status pill, no lifecycle buttons and a `text-xs text-dim` "Built in — cannot be deactivated or uninstalled." line;
the panel sorts it first under a one-line `bg-panel border-edge` note (`plugins-hub-note.tsx`). **Setup**
(`plugin-setup-checklist.tsx`, pure rules in `setup-summary.ts`): a native `<details>` (the `ScrollCollapsible`
idiom) under Adds to hubs that opens itself while a required step is unmet and is closed once Ready; its summary
carries "Setup", "N of M required done · K optional" and the summary `StatusChip` — "N steps left" (`warning`,
counts **required unmet only**), "Check setup" (`neutral`, only unknown-with-check required rows remain), "Ready"
(`success`), or "No setup needed" (`success`, empty list — a plain line, not a disclosure). The same chip sits in
the card header when the plugin declares setup. Each row is a nested `<details>` (open when required + unmet):
title + the api's `detail`, chips Optional / `HubKindChip` per `appliesTo` / state (Done `success`, To do
`warning`, unmet-optional, "Manual step" (no check) and "Not checked" all `neutral` — **unknown is never a warning
colour**); the body is `MarkdownBlock` instructions, "Where it goes on the server" (`pelican.eggHint`, `files`,
`variable` in `code`), links, and on rows with `pelican` hints a disabled `Button variant="secondary"` "Apply on
Pelican" with a `text-xs text-dim` coming-later line (ROK-1975). A `server_secret` row adds a placeholder-only
`pre`, "The value is issued in Raid Ledger and never shown here", and an "Issue token…" `buttonClass` link to
Integrations › Pelican Panel. Unmet steps never disable Install/Activate.

**Core claim prompt (ROK-2153) is not a plugin widget.** It is a core cell rendered by `hub-overview.tsx`
right after the Companion prompt, so a leader's `widgetPrefs` cannot hide or move it. A plugin takes part
through `PluginHandle.registerHubClaimProvider({ games, kinds, copy?, OptionsStep?, onClaimed?, overviewPrompt? })`
(`components/hub/claim/hub-claim-providers.ts`), gated like a widget (plugin active, game, kind).
`overviewPrompt: false` (default `true`) registers a provider that
answers the core claim route but never shows the Overview prompt: the Overview treats it as no provider (no
status GET, no cell, the Companion prompt is not held). WoW: Forever uses it (ROK-2153 S5). Declared
as a manifest `claim-provider` behaviour; membership, "no claim yet" and "something unclaimed" come from the
server status (`GET /guilds/:id/claim`), and the × stores the per-hub onboarding key `claim-character`
(server-side, permanent). Shown only on Overview. Adopters: Valheim (ROK-2153 S4, `plugins/valheim/hub/valheim-hub-claim-provider.ts`,
copy from its ROK-1933 `CLAIM_BANNER_COPY`; its Overview `claim-banner` widget is retired with no
`LEGACY_HUB_WIDGET_IDS` alias, and the Characters tab keeps its own banner with Link Steam). The WoW: Forever
claim-banner widget above moves onto it in its own phase.

### 4.28 Arrange list — reorder, hide and add the cells of a configurable grid (ROK-1918)

While an editor arranges a hub Overview, the bento grid is **replaced** by an order-truthful single-column
list (`web/src/components/hub/arrange/`). The grid is `md:grid-flow-dense`, so a wide card visually jumps over
narrow ones and empty widgets render nothing — dragging on the live grid would not land where the pointer
says. The list shows every widget, in saved order, including hidden and empty ones.

- **Row** (`ArrangeRow`): position, title + description, chips (`StatusChip neutral` "Wide", `warning`
  "Members only" / "Editors only", `neutral` "Hidden"), the owner muted (`text-xs text-muted` — "Core", or
  the plugin's badge label without a trailing "Plugin", from `widget-owner.ts`), then Move up / Move down /
  Hide as `Button ghost sm iconOnly` with `aria-label`s that name the widget.
- **Reorder.** Move up / Move down are the primary path on every device (Tab + Enter/Space; disabled at the
  ends; focus stays on the moved row's button, or moves to its other arrow when the pressed one is now
  disabled, and a drag drop focuses the dropped row — `use-arrange-focus.ts`). **Native HTML5 drag** on the six-dot grip is progressive
  enhancement at `DRAG_MQ` = `(min-width: 1024px) and (pointer: fine)` only — native DnD does not fire on touch
  and tablets get the phone layout (§4.18). No drag library (operator Q6). The drop line is a 2px `bg-success`
  bar centred in the 8px row gap: above the target when moving up, below it when moving down — the same
  index `moveTo(rows, from, to)` lands on. The row being dragged takes `border-edge-strong bg-overlay`.
- **Announce.** One polite `aria-live` region: "Events moved to position 3 of 8." (`moveAnnouncement`) for
  arrows and drag alike; "X added at position 1." for Add.
- **Hide** is a pressed-state toggle (`aria-pressed`, eye / eye-slash), **not** a `Switch`: the change is
  staged until Save (§4.11). A hidden row stays in place at `opacity-60` with the "Hidden" chip, so re-showing
  is one click and it keeps its slot.
- **Add** opens a picker (`Modal max-w-lg` at ≥1024px, `BottomSheet` below — §4.4); an added widget lands at
  the top, shown.
- **Layout.** The list sits in `grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_16rem]` with a `min-w-0` `<ol>`.
  Keep the explicit `grid-cols-1`: an implicit `auto` track sizes to the longest untruncated title, so on a
  phone every row outgrows the viewport and its Hide button is clipped off-screen (ROK-1918 e2e).
- **Footer** (sticky, docked above the phone bottom bar with `bottom-[var(--bottom-nav-clearance)] md:bottom-0` — the ROK-1875 bottom-nav pattern note): `Reset to default` (`ghost`, confirms) · `Cancel` (`secondary`, dirty guard →
  `DiscardChangesConfirm`) · `Save layout` (`primary`, disabled until dirty). Save writes the full order,
  hidden rows included.
- **Leaving with an unsaved draft** (`use-arrange-leave-guard.ts`). Cancel and an **in-hub tab switch** (any
  same-page `<a href="#…">` — `TabRow`, its More menu, jump links) ask through the one
  `DiscardChangesConfirm`; Discard exits and then applies the held hash. Reload / close / external links get
  `beforeunload`. **Not guarded:** a route change to another page, and Back/Forward between tabs — the app
  runs under `BrowserRouter`, which has no navigation blocker, and `popstate`/`hashchange` cannot be
  cancelled. Arrange mode belongs to one hub (keyed by hub id; a switch to another hub leaves it) and ends
  the moment the viewer loses edit rights.
- **Chunks.** Arrange mode is editor-only and lazy. `hub-page` must **not** gain another `import()`: every call
  site carries its own ~95-path `__vite__mapDeps` preload list (~0.5 KB gz) and the route has a gzip cap. Load
  editor-only Overview code through the single `overview-editor-tools.ts` loader, and import arrange pieces
  elsewhere (the `/dev/design-system` demo) **through that loader too** — importing `arrange-row` directly
  from a second chunk makes Rollup split a shared chunk, which adds a path to `hub-page`'s preload list.

**DO** — reuse `ArrangeRow` + `useRowDrag` + the `arrange-draft` helpers for any "order these cards" editor;
keep arrows as the always-available path. Sibling: the hub Resources editors' `ItemControls`
(`components/hub/content/list-editor-bits.tsx`) — the same arrow buttons and labels plus Remove, for a content list
that is edited, not arranged (no hide, no drag). **DON'T** — make drag the only way to reorder, show the grip on
touch, use a `Switch` for a staged hide, or drag on a dense grid. Rendered: `/dev/design-system#arrange-list`
(`arrange-list-section.tsx`, demo lazy-loaded from `arrange-list-demo.tsx` — the real row, drag hook and
helpers over sample rows; drag needs a mouse at ≥1024px); live at `/guilds/:id` → Overview → Arrange (editors).

### 4.29 Gallery grid + lightbox — one dialog, two modes (ROK-1942)

A hub's pictures (`GET /hubs/:guildId/media`, members + staff) on the Overview **Gallery** card and in ONE
dialog (`web/src/components/hub/gallery/`). Approved mockup frames 1–6
(`pending-approval/_approved/ROK-1942-hub-gallery/`); operator ruling 2026-10-24 adds the chips.

- **Tile** (`hub-gallery-tile.tsx`): a square `<button>` (`aspect-square`, ≥44px, `rounded-lg border-edge
  bg-panel`), the thumbnail `object-cover`, a "Death" badge (`border-danger`) and, for editors, "Hidden"
  (`opacity-50` image). Named for screen readers: "Death — Jasz, 2 h ago. Open picture". The card strip is
  8 tiles ≥1024px (4 columns), 6 below (3 columns); the See-all grid is 3 / 4 columns.
- **Chips** — All · Deaths · Screenshots (`hub-gallery-chips.tsx`, the §3.1 `FilterChip`, exclusive, shown only
  when the hub has both kinds; Screenshots = `screenshot` + `image` + `upload`). The same chips sit on the card, in the
  grid and in the viewer, and are one filter per hub (`hub-gallery-store.ts`). They are an in-card / in-dialog
  toggle, not a page's filter set, so the §4.1 funnel does not apply.
- **One dialog, two modes** (`hub-gallery-dialog.tsx`): `Modal maxWidth="max-w-3xl"` ≥1024px,
  `BottomSheet maxHeight="95vh"` below (§4.4). A card tile opens **viewer** mode at its index; "See all (N)"
  opens **grid** mode; a grid tile switches to viewer and "Back to all" returns — never a second dialog.
  Closing (Escape, ×, backdrop, swipe) refocuses the element that opened it.
- **Viewer** (`hub-gallery-viewer.tsx`): "3 of 24" (`aria-live`), the full picture `object-contain` in a
  `bg-media-well` well (`aspect-[4/3]`, `lg:aspect-video`; near-black in every scheme, "Loading picture…" in `text-media-well-foreground`), 44px `Button secondary iconOnly` Prev / Next
  ("Previous picture" / "Next picture", `aria-disabled` at either end so focus stays put) over its edges, ←/→ keys (not while typing). Prev/Next walk the
  **filtered** set and page in more through `nextCursor` at the loaded end. Caption: kind badge, author,
  date + relative time, source ("From Discord"; a member upload says "Uploaded", ROK-1965), the optional decorator link.
- **Single picture** (ROK-2074, `openHubPicture(guildId, { url, alt, auth? }, returnFocus)`): a picture that is not
  a Gallery item — an uploaded hub crest, a BG3 save shot with no Gallery twin — opens alone in the same shell and
  well, titled "Picture": no count, Prev / Next, chips, caption or footer; close + focus return as above. With
  `{ mediaId }` it opens the normal viewer on that item instead. Callers: the hero crest ("View hub picture"; its
  pencil badge is the separate "Change crest" target) and the BG3 "Where we are" screenshot.
- **Zoom** (ROK-2075, `hub-gallery-stage.tsx` + `use-gallery-zoom.ts` / `gallery-zoom.math.ts`, both viewer and
  single picture): pinch, Ctrl/⌘ + wheel (a trackpad pinch) and double-tap / double-click (fit ↔ 2×) zoom about the
  fingers / pointer, 1× (fit) … 4×; one pointer drags the picture while zoomed, clamped to the well; a plain wheel and a
  vertical finger still scroll the sheet (`touch-action: pan-y` at fit, `none` zoomed). Controls bottom-right inside the
  well (`hub-gallery-zoom-controls.tsx`): a `role="group"` "Zoom" of three 44px `Button secondary iconOnly` —
  "Zoom out" (`MinusIcon`), "Zoom in" (`PlusIcon`), "Fit picture" (`ArrowsPointingInIcon`), ×1.5 a step,
  `aria-disabled` at 1× / 4× / fit (focus stays) — and an sr-only `aria-live` "Zoom 150%" / "Fit". Keys on the viewer:
  `+` `=` `-` `_` `0`; ←/→/↑/↓ **pan while zoomed** and walk pictures **only at fit**; a horizontal touch swipe
  (≥48px) walks pictures only at fit. Prev / Next stay clickable while zoomed. A new picture opens at fit; closing
  drops the zoom. The well scales the `full` rendition (≤2048px) — there is no larger one to swap in.
  **New pattern: zoom / pan inside the §4.29 viewer — the §4.25 `MapViewport` is plugin-owned (Valheim) and
  texture-space, and the Core boundary guard forbids importing it.** DON'T import the map maths into Core.
- **Footer** (bare buttons in the overlay's `OVERLAY_FOOTER_CLASS` bar, always shown): grid → `Add picture`, then
  `Load more` (24 a page) while `nextCursor`; viewer → `Back to all`, editors `Hide` (`warning-soft`) / `Unhide`
  (`success-soft`), and `Remove` (`destructive-soft`) on an item whose server-computed `canRemove` is true (the hub
  leader, or the member who uploaded it — ROK-1965) that asks inline ("Remove for good", `destructive`) instead of
  stacking a confirm.
- **Add picture** (ROK-1965, `hub-gallery-add-picture.tsx`): the §3.1 `FilePicker` (`secondary`, accept PNG / JPEG
  / WebP, one file per pick, no caption step) in the card header before "See all (N)" — "＋ Add" below 1024px, the
  accessible name stays "Add picture" — and in the grid footer. Picking uploads at once; the button is disabled and
  reads "Uploading… 40%"; success toasts "Picture added" and refreshes every Gallery query for the hub; each error
  `code` toasts its plain copy (`hub-media-upload-copy.ts`). A pick over 9 MiB is re-encoded in the browser first
  (`hub-media-shrink.ts`: canvas ≤4096px, JPEG q0.92 → q0.8). No drop zone in v1. No new primitive.
- **Images** are behind the bearer token: `useHubMediaImageUrl(path)` fetches → object URL (revoked); a
  missing file leaves the tile's `bg-panel` / the viewer's "Loading picture…".

**New pattern: square thumbnail grid tile + image viewer inside the Modal / BottomSheet pair** — the only
game-detail screenshots (`ScreenshotGallery`, ROK-2344) use the same Modal / BottomSheet pair and `bg-media-well` stage with their own small viewer (no zoom, chips or footer — public IGDB URLs, not hub media). **DON'T** stack a viewer dialog over
the grid, build a custom image overlay, or put the chips in a §4.1 funnel. **Light / Dark** — every surface is
a token; the well is `bg-media-well` — a DARK stage in both families (operator ruling), the one token no scheme
remaps (`media-well.guard.test.ts`). ←/→ only act on keys aimed inside the dialog. Rendered: `/dev/design-system#hub-widgets` → "Gallery card + lightbox" (`hub-gallery-demo.tsx`, the
real grid + dialog over a seeded demo cache — two items are member uploads with the "Uploaded" caption, "Open as a
member" shows only the uploader's Remove, and a states row renders Add picture / "Add", "Uploading… 40%" via
`HubGalleryAddPictureView` and the empty member card `HubGalleryEmpty`); live on a Valheim server hub's Overview (`/hubs/:id`).

- **Mounted once by the hub page (ROK-1941 D14; moved up from the Overview by ROK-2074)** — `hub-gallery-dialog-mount.tsx`
  in `hub-page.tsx`, not inside the Gallery card, so any widget — and the hero crest, on every tab — opens it through
  `useHubGalleryStore().openGallery(…)` or `openHubPicture(…)` even when the card is hidden. A viewer request carries `mediaId`; a picture past the loaded pages is paged in (≤10 pages)
  while the dialog shows "Loading pictures…" — never a different picture first — then falls back to `index`.

**New pattern: thumbnail strip in a meter row (ROK-1941, operator Q1 = A)** — `ValheimDeathsPictures`
(`plugins/valheim/hub/valheim-deaths-pictures.tsx`). Nothing else in the inventory puts image thumbs in a
list row. A second line under a `GuildMeter` row, a SIBLING of the row's `<Link>`s (never nested): up to three
`Button variant="bare"` 44px targets (`p-0.5`), each a 40px `rounded-md border-edge bg-panel` tile with the
`object-cover` thumb (`group-hover:border-edge-strong`, `brightness-110`), then "+N" in the same tile
(`text-secondary` → `text-foreground` on hover). `role="group"` named "<name>'s death pictures"; a thumb is
named like a Gallery tile ("Death — Jasz, 1 day ago. Open picture"), "+N" "N more death pictures. Open the
gallery". A thumb opens the §4.29 viewer at that `mediaId` with the Deaths chip; "+N" the grid on Deaths. A row
with no pictures renders exactly as before. **DON'T** put the thumbs inside the row link or build a separate
viewer. **Light / Dark** — tokens only (`border-edge`, `bg-panel`, `text-secondary`), checked in both families.

### 4.30 Small vertical histogram — CSS bars on tokens (ROK-1921)

**New pattern** — the inventory has no chart primitive, and recharts is too heavy for one hub card. Used by the
§4.27 Forever **Level progression** widget (`web/src/plugins/wow/hub-widgets/level-progression-widget.tsx`).

- A `role="group"` (`aria-label` names the measure, e.g. "Members per level range") `flex items-end gap-1` row of
  equal-width columns. Each column is ONE link (`<a href="#members">`, `FOCUS_RING`) whose `aria-label` carries
  the whole fact ("Levels 20–29: 4 members"); its visible parts are `aria-hidden`.
- Column, top to bottom: the count (`text-xs font-semibold text-foreground`), an `h-24 rounded-sm bg-overlay`
  track with a `bg-secondary` fill sized by inline `height: N%` relative to the tallest bucket (a non-zero bucket
  gets at least 4%, so it never vanishes), and the axis label (`text-[10px] text-muted`, truncated). Hover dims
  the fill (`group-hover:opacity-80`).
- The fill is neutral (`bg-secondary`), like the §3.2 `GuildMeter` `neutral` tone: a distribution is not good or
  bad. Tokens only, so it reads in every scheme; check `default-dark` AND `default-light`.

**DO** — use it for ≤ ~10 buckets of one count. **DON'T** — add per-bar colours, use it for a single proportion
(that is a `GuildMeter`), or reach for a chart library inside a hub widget. Sample: `/dev/design-system` → "Pattern — meter
tones and CSS histogram" (`meter-histogram-section.tsx`, static data); live on a Forever guild hub Overview.

### 4.31 Masonry-packed card grid (hub Overview bento, ROK-2043)

**New pattern** — a CSS grid row is as tall as its tallest cell, so a short card left a hole below it.
`useMasonryRows(ref)` (`web/src/components/hub/layout/use-masonry-rows.ts`, maths in `masonry-pack.ts`)
packs the grid's direct children: each card keeps the column its arranged order gives it in a plain
row-by-row layout and its own `col-span`, and starts one gap below the card(s) above it.

- **Grid classes.** The usual `grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3` plus
  `MASONRY_GRID_CLASS` (`md:auto-rows-[2px] md:gap-y-0 md:items-start`): 2px row tracks, no row gap (the
  gap is reserved inside each card's `grid-row-end: span N`, N = ceil((height + gap) / 2)), cells at their
  own height. Spans stay on the cells as classes (`md:col-span-2`, `lg:col-span-3`); the hook writes only
  `grid-column-start` / `grid-row-start` / `grid-row-end` inline.
- **Phone stays a plain stack.** The hook applies only when the grid resolves to ≥ 2 px column tracks and a
  px `grid-auto-rows`, so below 768px (one column), a `hidden` grid, or a test env without ResizeObserver it
  writes nothing.
- **One ResizeObserver per grid**, on the children only (never the grid — its own height changes in the
  callback). The callback reads every size, then writes every placement. A MutationObserver hands it new
  children (a lazy card resolving inside a Suspense). Unmount clears the inline styles.

**DON'T** — add `grid-flow-dense` (later cards jump into earlier holes and scramble the arranged order),
use CSS `masonry` / `grid-template-rows: masonry` (not shipped everywhere), or give a grid cell `h-full`
(its height would follow the span the hook just set and grow every frame). The arrange list (§4.28) is a
list, not this grid.

Sample: `/dev/design-system` → "Pattern — masonry-packed card grid" (`masonry-grid-section.tsx` + lazy
`masonry-grid-demo.tsx`: the real hook over mixed-height span-1 / span-2 cards, in both colour families via the
side-by-side view); live on every hub Overview.

### 4.32 Windowed member list — fixed-height rows, hand-rolled (ROK-1173)

**New pattern** — nothing in the inventory renders only the visible slice of a long list, and the operator ruled
against a new dependency (Q1: no `@tanstack/react-virtual`). Used by the hub Members tab
(`web/src/components/hub/hub-member-virtual-list.tsx`, `hub-member-virtual.helpers.ts`, shells in `hub-member-table.tsx`).

- One scroll box, `max-h-[70vh] overflow-auto`, `role="region" aria-label="Members list" tabIndex={0}`. The viewport
  height is `round(innerHeight × 0.7)` (no DOM measuring); `virtualSlice()` maps `scrollTop` to the mounted bands
  plus a top and bottom spacer (`<tbody aria-hidden>` / `<div aria-hidden>`), with 8 rows of overscan.
- **Every row has a FIXED height**, set inline: table row 44px / band heading 32px (≥1024px); card 64px, or 90px
  when a column sets `cardLine: 'own'` / heading 32px (below). The card height is **derived**, never typed:
  `cardRowHeight(lines)` = 2 × 8px padding + lines × 22px (a Pill's height) + 4px gaps, and `cardMetrics(columns)`
  feeds both the card and the virtualiser. A card is up to **three lines** (ROK-2155): the first column (identity),
  one meta line with the rest, and — only for `cardLine: 'own'` columns (WoW professions) — a third line. Every line
  stays one line: `whitespace-nowrap`, `truncate`, `flex-nowrap overflow-hidden`; a cell that must not shrink (WoW
  rank: "Guild Master") is `shrink-0 whitespace-nowrap`; a strip of icons (`ProfessionBadges`) shows one line
  (`flex-wrap max-h-4 overflow-hidden`) so an icon drops whole instead of clipping mid-glyph. Anything added to a row
  (avatar 20px `loading="lazy"`, the "You" `Pill`, a class dot) must fit that height. Rows are not focus traps; the
  region itself is the tab stop.
- **Whole-row click is opt-in per hub kind (ROK-2155).** A column's `rowLink` is a hook returning the href of the ONE
  link its cell renders (WoW's name: the character page, or the read-only roster page), or `undefined` for a
  plain-text name. Only rows with an href look clickable (`hover:bg-panel`, and `cursor-pointer` on the table).
  - **Cards (<1024px):** the card is `relative` and the name link gets `STRETCHED_LINK`
    (`after:absolute after:-inset-px`, `character-link.tsx`) — the §4.2 StretchedAction idea as the link's own
    `::after`, so the whole card opens it. One link per row, never a duplicate anchor, never `role="button"`.
  - **Table (≥1024px):** no overlay — `position: relative` on a `<tr>` is not a reliable containing block in WebKit.
    The `<tr>` gets a **mouse-only** `onClick` that navigates to the same href, ignoring clicks inside
    `a`/`button`/`input`/`[role=button]` and modified or non-left clicks (ctrl/cmd-click goes to the name link). No
    `tabIndex` on the row: keyboard users keep the name link as the one tab stop.
  - Anything that must stay hoverable above a card overlay on a hover shell gets `lg:relative` (not bare `relative`,
    which turns that part of a touch card into a tap dead zone). Community and server hubs set no `rowLink`.
- **A11y + scroll:** the table carries `aria-rowcount` (all rows + headings + the header row) and each mounted row
  its `aria-rowindex`; cards carry `aria-setsize` / `aria-posinset` within their band. A scroll that unmounts the
  focused row moves focus to the region (never `<body>`). A new `bands` array (sort, filter, search, grouping)
  scrolls the box back to the top.
- Rank bands stay (idle view); a band wholly outside the window is not in the DOM, so a smoke selector on a band
  test id only works for bands near the top.
- **Class dot:** `h-2 w-2 rounded-full bg-class-<slug>` + `aria-hidden`, before the class name, which stays text.

**DO** — reuse `HubMemberVirtualList` for any hub list that can reach hundreds of rows. **DON'T** — give a row
variable height (a third card line is a fixed per-hub-kind height, not per row), add a virtualisation library, or use a class colour for text. Sample: `/dev/design-system` →
"Windowed member list + class dots" (`member-list-section.tsx`, 2,000 static rows, both shells).

### 4.33 Wizard sub-step rail (ROK-1703)

One top-level wizard step that holds several short screens (the setup wizard's **Discord** step, 4a–4e) gets a **sub-step rail** inside the step, never more top-level stepper dots.

- **Where:** `web/src/components/admin/onboarding/discord/discord-substep-rail.tsx`, laid out by the step container in a `lg:grid-cols-[13rem_minmax(0,1fr)]` grid.
- **≥1024px:** a `<nav aria-label>` with a titled `<ol>`; each item is a 24px numbered marker + label. Done = `success` check marker, current = `border-success text-success` marker + `bg-overlay` row with `aria-current="step"`, upcoming = `border-edge text-muted`. Items up to the furthest reachable screen are `Button variant="bare"` rows (44px); later ones are inert.
- **<1024px (§4.18):** collapses to one line above the card: "Connect Discord · n of 5 **Label**".
- **The screen frame** (`substep-screen.tsx`): "Step n of 5" eyebrow, `h2`, lead, body, then a footer with Back (ghost) left and the primary action plus an `aria-live` status line right.
- **Not** §4.24's setup checklist: that is a status list; this is navigation. Tokens only — it reads the same in every theme.
- **Rendered:** `/dev/design-system#wizard-substep-rail` (`wizard-substep-rail-section.tsx`, lazy demo) drives the real rail.

### 4.34 Story viewer — a full-screen paged story (ROK-2187)

`StoryViewer` (`web/src/components/ui/story-viewer.tsx`) is the one way to show a sequence of full-screen
cards the player pages through (first user: **GG <year>**). New pattern: nothing in §3 was a paged
sequence — `Modal` / `BottomSheet` are dialogs of content, not a deck.

- **Phone (<1024px):** the story fills the viewport (`h-dvh`). **≥1024px:** a centred `aspect-[9/16]` card
  (≤400px wide) on `bg-backdrop` with 48px round `Button secondary iconOnly` side arrows, disabled at the bounds.
- **Navigation:** right half = next, left half = back (tap zones start below the header so × and header
  controls stay pressable); swipe ≥40px horizontally; ←/→ on the window (ignored in a field or inside
  another `aria-modal` layer); Esc via `useEscapeLayer`, so a share sheet opened above closes first.
  Never wraps.
- **Auto-advance (operator ruling 2026-11-12, `use-story-autoplay.ts`):** each slide moves on after
  `autoAdvanceMs` (default 7000) or its own `durationMs` (a trailer/summary card can differ);
  `autoAdvance={false}` turns it off and `prefers-reduced-motion` always does (tap only, static segment, no
  ⏸ button). Stops at the last slide. **Pauses:** press-and-hold on a tap zone >200ms (`use-hold-to-pause.ts`
  — release resumes and the hold never pages; a quick tap still pages), Space or the header's ghost
  `iconOnly` play/pause button ("Pause story" / "Play story"), a hidden tab (`useDocumentHidden`), the
  `paused` prop, and slide content via `useStoryControls().pause()/resume()` (`story-controls.ts`) — that
  pause is scoped to its slide, so paging away drops it. The time left survives a pause.
- **Progress:** one 4px `bg-foreground/20` segment per slide, `bg-foreground` fill up to the current one
  (with auto-advance the current fill runs the `story-progress` scaleX keyframes over the slide's duration
  and freezes while paused), `aria-hidden` — a polite live region says "Slide n of N: <label>" instead.
- **A11y:** `role="dialog" aria-modal` named by `title`; the current slide is `role="group"
  aria-roledescription="slide"` named "n of N: <label>"; focus trapped and restored on close. On desktop
  the tap zones leave the tab order (the arrows are the controls); on phone they are the buttons.
- **Slide content** sits above the tap zones with `pointer-events: none`; `a`, `button`, `input`, `select`,
  `textarea`, `label` and `iframe` inside opt back in — put controls in those elements, not on a `div`.
- **Backgrounds:** per slide (`background` prop). `KenBurnsBackground` pans/zooms a screenshot
  (`story-ken-burns` keyframes in index.css) under a `backdrop` scrim; reduced motion = the same image
  static; no `src` = `from-panel to-backdrop` gradient. A video trailer is **never** a background (YouTube
  RMF) — it is a visible framed player inside the slide content.
- **Motion:** the slide entrance (`story-slide-in`, `--spring-smooth`) and Ken Burns are dropped entirely
  under `prefers-reduced-motion` (`usePrefersReducedMotion`), not just shortened.
- **Colours:** tokens only; slide art that wants a tint derives it from token accents with `color-mix`.
- **Rendered:** `/dev/design-system#story-viewer` (`story-viewer-section.tsx`, lazy demo) opens the real viewer.

**GG <year> on the story viewer (ROK-2187).** Card bodies compose `components/gg/gg-card-parts.tsx`
(`GgCardBody` / `GgKicker` / `GgTitle` / `GgLede` / `GgHuge` / `GgStats` / `GgChip` / `GgRankRow`) — never a
bespoke card shell. Year visuals live in `components/gg/gg-year-visuals.tsx`: `GgMonthHistogram` (12 bars,
`bg-foreground/20`, the busiest month `bg-success`) and `GgWeekStreak` (13-column week grid, attended
`bg-success`, the longest streak `bg-busy` + `ring-busy/35`); both are `role="img"` with a spoken summary.
Save-Data or an `effectiveType` below 4g (`ggPrefersLowData`, `components/gg/gg-low-data.ts`) means stills
only: `KenBurnsBackground still`, and the top-game trailer player is replaced by a muted note. The Summary
card ends with the share panel and a `Button secondary` "Replay" that remounts the story at the intro gate.


### 4.35 Event discussion — event-page card + forum event header (ROK-2226)

Approved mockup (operator, 2026-11-16, Q1–Q4 as recommended). Rendered: `/dev/design-system` → Primitives → "Event discussion" and "Poll / lineup discussion" (`subject-discussion-demo.tsx`).

- **Discussion card** (`pages/event-detail/EventDiscussionCard.tsx`, composed from the subject-agnostic `components/discussion/discussion-card-parts.tsx` — ROK-2272 S9) — after the Signups roster, before Activity. Same frame as the
  page's other cards (`bg-surface border-edge rounded-xl p-4`). A compact reply preview: 28px `AvatarWithFallback`, name
  (`text-foreground`), time (`text-dim`), body `line-clamp-2` `text-secondary`, rows split by `border-edge-subtle`. Empty =
  `QuietEmpty`. The CTA is a router `Link` styled with `buttonClass` and NAVIGATES to `/events/<id>?discussion=1` (the panel
  below) — never an inline composer (Q2). Reader without write → muted "Sign up to join the discussion." + a small primary
  "Sign up" `Button` running the page's own signup action (absent when the viewer cannot join) + secondary "Read the full
  thread"; cannot read → header + count only; locked → neutral `Pill` "Closed" + `ForumLockBar`. `forum-latest-widget`
  lists titles, not reply bodies, so it does not fit here.
- **Poll / lineup Discussion card** (`components/discussion/SubjectDiscussionCard.tsx`, lazy via `subject-discussion-lazy.tsx`;
  ROK-2272 S9) — the same frame, heading, preview and `QuietEmpty` as the event card (shared `discussion-card-parts`, test ids
  `<kind>-discussion-*`), on the scheduling-poll page (after the composite / the locked-in outcome) and the lineup page (before
  Activity). These subjects have no thread panel route, so a viewer who may reply (R7: voted / nominated) gets the forum's own
  `ForumReplyComposerView` inline — the one deliberate difference from the event card's navigate-only CTA (Q2). Reader → muted
  "Vote in the poll to join the discussion." / "Nominate or vote to join the discussion."; a locked-in poll is read-only with a
  primary "View the event" link and the line "This poll is decided — discussion continues on the event"; locked →
  `ForumLockBar` with the subject line "This discussion is closed" (its `line` override — never the event lock copy); hub members also get a secondary "Read the full thread" (hub Forum
  tab). A private poll 404s and a hub-less one answers `none`; either hides the card. Only a *locked-in* poll (`scheduled`
  match) is read-only — an active reschedule poll with a linked event keeps the reply box. Votes, suggestions, nominations,
  withdrawals and hub Forum replies refresh the card (`hooks/subject-discussion-key.ts`), and the reply box is keyed by
  subject so a draft never carries to another poll. Pass `flush` to the frame on `space-y-*` pages.
- **Discussion panel** (`pages/event-detail/EventDiscussionPanel.tsx`, L4b) — `?discussion=1` swaps the card for the full
  thread in the same card frame: "← Back to event" (the Back-to-Forum idiom), title + `ForumEventPills`, a muted
  `UsersIcon` "N / M signed up" line, `ForumLockBar` when locked, then the forum's own `ForumMessage` root (no menu — the
  root is system-managed), `ForumReplyItemView` rows, `MoreReplies` and `ForumReplyComposerView` — the hub thread's parts
  fed by the event-scoped routes, so a signed-up non-member never meets the members-only hub forum (OQ-11).
- **Forum event header** (`components/hub/forum/forum-event-header.tsx`) — a `bg-surface border-edge rounded-lg` box above an
  event thread's root: date · time range (viewer TZ), `Pill tone="warning"` Cancelled, "View event →" (`text-success` link,
  the Back-to-Forum idiom), then `ForumLockBar` when locked.
- **Row pills** (`ForumEventPills`) — neutral `Pill` "Event · Sat 22 Nov" (calendar icon) and "Closed" (lock icon) on Forum list
  and Latest rows. **DON'T** build a separate "via Discord" chip for Discord-synced replies here — reuse the ROK-2208 one.

**ROK-2229 — mockup parity** (same approved mockup). Four patterns, all on event threads only; a normal thread keeps its
author avatar, author byline, stored title and root preview:

- **Dated title** — `forumThreadTitle()` (`forum-event-format.ts`) displays "<title> — Sat 22 Nov" (viewer TZ) on the Forum
  list row and the thread-view heading; the stored title is unchanged. The heading's `ForumEventPills` then reads a bare
  "Event" (`withDate={false}`) so the date is not said twice. The event-page card/panel and the Overview **Latest threads**
  widget keep the bare title: the mockup does not date them and the event page already shows the date.
- **System-owned row avatar** — an event-thread row shows a calendar mark (`CalendarIcon` `h-4 w-4` on a `h-9 w-9
  rounded-full bg-overlay text-muted` circle) where the author avatar goes, and "Event thread · <age>" instead of
  "<author> · <age>". The row belongs to the event, not to whoever created it. **DON'T** use it for a person.
- **Latest-reply preview line** — the row's preview is the newest live reply as "<author>: <text>" (`latestReply`, one
  batched `DISTINCT ON` query per page; removed replies never qualify), falling back to the root preview when the thread
  has none. It sits in the slot and styling of the normal root preview.
- **Raid Ledger byline + client-rendered root** (`forum-event-root.tsx`) — the opening post is attributed to the app:
  `AvatarWithFallback` with the brand mark `/favicon.svg` (initials on failure), "Raid Ledger" (`font-semibold
  text-foreground`) over "Created when the event was scheduled · <age>" (`text-xs text-dim`). Its body is built on the
  client ("Discussion for **<title>**, Sat 22 Nov 19:00. Signed-up players (bench included) can post here.") so the date
  reads in the viewer's timezone. Shared by the hub thread view and the event-page panel (`ForumRootMessage`). The event
  header adds "N / M signed up" (`signupLabel`; "N signed up" uncapped). M is the capacity signups are allocated against —
  the slot roster first, else maxAttendees; a 0 cap reads "N / 0" (always full), never uncapped. The api resolves it for
  the hub thread (`resolveEventCapacity`); the event-page panel header (`signedUpLabel`) mirrors the same rule in
  `web/src/lib/event-capacity.ts`, so both headers of one discussion agree.
