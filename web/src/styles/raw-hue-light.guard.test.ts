import { describe, it, expect } from 'vitest';
import { defined } from '../test/defined';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { AA_SMALL_TEXT, composite, contrastRatio, stripComments } from './wcag-contrast';
import { lightBgRules, lightSchemes, lightTextRules, parseSchemeGroup } from './light-scheme-css';
import { stripComments as stripCodeComments } from '../test/form-primitives-count';

/**
 * Raw-hue light-contrast guard (ROK-1586 follow-up).
 *
 * The app paints chips, badges and pills with raw Tailwind accent hues
 * (`text-amber-300`, `text-red-400` …) — dark-first shades that are illegible on a
 * light surface. `index.css` repaints them for the six light schemes. Fleet plan
 * 2026-09-22-2141-6754 step 1 failed ("Amber and red are still hard to read on light")
 * because those repaints were measured against `#fff` only — the chip sits on its own
 * `/10` tint over the panel — and because `text-amber-300`, `text-red-300`,
 * `text-indigo-300` and `text-blue-400` had no repaint at all.
 *
 * This guard reads every light `.text-{hue}-{shade}` repaint (plus its `/NN` opacity
 * variants and `hover:` rules) out of `index.css` and measures it where it is really
 * read, on EVERY light scheme: its surface, its panel, and the hue's own `-500/10` tint
 * composited over that panel. The badge-overlay rules (dark shades kept
 * on dark game-cover art) are deliberately excluded by the selector shape.
 */

const css = stripComments(readFileSync(resolve(__dirname, '../index.css'), 'utf-8'));

/**
 * Every light scheme's own surface and panel — the shared light block is NOT enough:
 * celestial (#e4ddd0), quest-log (#f0e4c8) and dawn (#ffe8d0) panels are far darker
 * than the shared #f1f5f9, and a repaint that clears the shared panel can fail there.
 */
const SCHEMES = lightSchemes(css);

/** Tailwind `-500` of each hue — what a `bg-{hue}-500/10` chip tint is mixed from. */
const TINT_500: Record<string, string> = {
    red: '#ef4444',
    amber: '#f59e0b',
    yellow: '#eab308',
    green: '#22c55e',
    emerald: '#10b981',
    purple: '#a855f7',
    indigo: '#6366f1',
    cyan: '#06b6d4',
    blue: '#3b82f6',
    teal: '#14b8a6',
    gray: '#6b7280',
    // ROK-2338: hues first repainted by the coverage guard's sweep.
    orange: '#f97316',
    rose: '#f43f5e',
    sky: '#0ea5e9',
    violet: '#8b5cf6',
    fuchsia: '#d946ef',
};

/**
 * Classes that MUST be repainted on light. The first four are the chips of the dev
 * sheet's "Semantic accents" row (`tokens-section.tsx` ACCENTS); the rest are the
 * shipped semantic shades with the most call sites.
 */
const REQUIRED = [
    'emerald-300', 'amber-300', 'red-300', 'indigo-300',
    'emerald-400', 'emerald-500', 'amber-400', 'red-400', 'yellow-400', 'yellow-500',
    'green-400', 'green-500', 'purple-400', 'indigo-400', 'cyan-300', 'cyan-400',
    'blue-300', 'blue-400', 'teal-400', 'gray-400',
    // ROK-2338: hues first repainted by the coverage guard's sweep.
    'gray-300', 'gray-500', 'green-300', 'purple-300', 'violet-300', 'violet-400', 'sky-300',
    'orange-400', 'rose-400', 'fuchsia-400', 'yellow-300', 'yellow-600',
];

/** `hover:` / `group-hover:` repaints that MUST exist (ROK-2338): the plain repaint does not reach the hover state. */
const REQUIRED_VARIANTS = [
    'hover:text-violet-300', 'hover:text-emerald-200', 'hover:text-emerald-400', 'hover:text-blue-300',
    'hover:text-blue-400', 'hover:text-indigo-300', 'hover:text-indigo-400',
    'group-hover:text-emerald-300', 'group-hover:text-emerald-400', 'group-hover:text-indigo-400',
];

/** Plain, opacity-variant (`/60`) and `hover:` repaints scoped to the light scheme set. */
const RULES = lightTextRules(css, SCHEMES.map((s) => s.name));
const repaints = new Map(RULES.filter((r) => r.alpha === 1).map((r) => [r.cls, r.color]));

/**
 * Every [class, scheme · background, painted text, background hex] a repaint must clear
 * AA on: each light scheme's surface, its panel, and the hue's `-500/10` tint over that
 * panel. An rgba repaint is composited over the background first — that is what is read.
 */
const CASES = RULES.filter((r) => TINT_500[r.hue] !== undefined).flatMap((r) =>
    SCHEMES.flatMap(({ name, surface, panel }) =>
        ([
            ['--color-surface', surface],
            ['--color-panel', panel],
            [`bg-${r.hue}-500/10 over --color-panel`, composite(defined(TINT_500[r.hue], `TINT_500.${r.hue}`), panel, 0.1)],
        ] as const).map(([bgName, bg]) => {
            const painted = r.alpha === 1 ? r.color : composite(r.color, bg, r.alpha);
            return [r.cls, `${name} · ${bgName}`, painted, bg] as const;
        }),
    ),
);

/**
 * Every `[variant:]text-{hue}-{shade}/{alpha}` written in shipped markup — `web/src` minus the
 * DEMO_MODE-only `dev/` tree and test files, comments stripped. `index.css` repaints only a
 * handful of these opacity variants; any other one paints its dark-first hue on a light panel
 * (`text-emerald-300/80` is ~1.5:1 on white). Use a token (`text-success` / `-warning` /
 * `-danger`) instead — tokens flip with the scheme at any alpha.
 */
const SRC = resolve(__dirname, '..');
const ALPHA_TEXT = /(?<![\w-])((?:[a-z-]+:)*)text-([a-z]+)-(\d{2,3})\/(\d{1,3})(?![\w-])/g;

/** Shipped `.ts` / `.tsx` under `web/src`, minus tests and the DEMO_MODE-only `dev/` tree. */
function shippedFiles(): string[] {
    return (readdirSync(SRC, { recursive: true }) as string[])
        .map((f) => f.split(sep).join('/'))
        .filter((f) => /\.tsx?$/.test(f) && !/\.(test|spec)\.tsx?$/.test(f) && !f.startsWith('dev/'))
        .sort();
}

function alphaTextUses(): { where: string; cls: string }[] {
    return shippedFiles().flatMap((f) => {
        const src = readFileSync(join(SRC, f), 'utf-8');
        return [...stripCodeComments(src).matchAll(ALPHA_TEXT)].map(([, variants, hue, shade, alpha]) => {
            const cls = `${variants}text-${hue}-${shade}/${alpha}`;
            return { where: `${f}:${src.split('\n').findIndex((l) => l.includes(cls)) + 1}`, cls };
        });
    });
}

const ALPHA_USES = alphaTextUses();
const REPAINTED = new Set(RULES.map((r) => r.cls));

describe('raw-hue opacity text variants in shipped markup', () => {
    it('the scanner reads markup: it finds at least one repainted variant in use', () => {
        expect(ALPHA_USES.some((u) => REPAINTED.has(u.cls)), 'no repainted `text-{hue}-{shade}/{alpha}` found — the scanner is not reading web/src').toBe(true);
    });

    it('every text-{hue}-{shade}/{alpha} outside web/src/dev has a light repaint in index.css', () => {
        const unrepainted = ALPHA_USES.filter((u) => !REPAINTED.has(u.cls)).map((u) => `${u.where} ${u.cls}`);
        expect(
            unrepainted,
            'these opacity variants have NO light repaint — they render the dark-first hue on a light panel. Use text-success / text-warning / text-danger (or a repainted class)',
        ).toEqual([]);
    });
});

describe('raw Tailwind accent hues on light (ROK-1586)', () => {
    it('finds every light scheme with a surface and panel', () => {
        expect(SCHEMES.map((s) => s.name).sort()).toEqual(['celestial', 'dawn', 'holy', 'light', 'quest-log', 'sky']);
        for (const s of SCHEMES) expect(s.surface && s.panel, `${s.name} has no surface/panel`).toMatch(/^#[0-9a-f]{6}$/);
    });

    it('finds the light repaint block, its opacity variants and its hover rules', () => {
        expect(repaints.size, 'no `.text-{hue}-{shade}` light repaints were parsed out of index.css').toBeGreaterThan(0);
        expect(RULES.map((r) => r.cls)).toEqual(expect.arrayContaining(['text-red-400/60', 'text-amber-400/60', 'hover:text-red-300']));
    });

    it.each(REQUIRED)('text-%s is repainted for the light schemes', (cls) => {
        expect(
            repaints.get(`text-${cls}`),
            `text-${cls} has NO light repaint in index.css — it renders its dark-first shade on a light surface`,
        ).toBeDefined();
    });

    it.each(REQUIRED_VARIANTS)('%s is repainted for the light schemes', (cls) => {
        expect(repaints.get(cls), `${cls} has NO light repaint in index.css — the hover state paints its dark-first shade`).toBeDefined();
    });

    it.each(CASES)('light %s clears AA on %s', (cls, where, painted, bg) => {
        const ratio = contrastRatio(painted, bg);
        expect(
            ratio,
            `light ${cls} (painted ${painted}) is ${ratio}:1 on ${where} (${bg}) — needs ${AA_SMALL_TEXT}:1`,
        ).toBeGreaterThanOrEqual(AA_SMALL_TEXT);
    });
});

/**
 * Repainted text on the tint it actually ships on (ROK-2338, Codex P2). The `-500/10` case above
 * is synthetic; shipped chips pair a repainted hue with their own tint — `bg-purple-600/30
 * text-purple-300` (role-colors.ts), `bg-purple-950/40 … text-purple-300` (talent pills), which
 * read ~3.5:1 and ~2.2:1 on celestial under the raw tint. A pair is a plain repainted
 * `text-{hue}-{shade}` and a plain `bg-{hue}-{shade}/{NN}` in one string literal, or in one
 * single-line object literal (`{ bg: 'bg-blue-500/15', text: 'text-blue-300' }`). The tint is
 * its light repaint when index.css has one, else its raw Tailwind shade, over each light
 * scheme's surface and panel.
 */
const BG_REPAINTS = lightBgRules(css, SCHEMES.map((s) => s.name));

/** Raw Tailwind shades of paired tints with NO light repaint; the `-500`s come from TINT_500. */
const RAW_TINT: Record<string, string> = { 'emerald-600': '#059669', 'amber-300': '#fcd34d' };

const PAIR_UNIT = /'[^'\n]*'|"[^"\n]*"|`[^`]*`|\{[^{}\n]*\}/g;
const PAIR_TOKEN = /(?<![\w:/-])(text|bg)-([a-z]+)-(\d{2,3})(?:\/(\d{1,3}))?(?![\w/-])/g;

interface TintPair { text: string; bg: string; where: string }

function tintPairs(): TintPair[] {
    const pairs = new Map<string, TintPair>();
    for (const f of shippedFiles()) {
        const raw = readFileSync(join(SRC, f), 'utf-8');
        for (const [unit] of stripCodeComments(raw).matchAll(PAIR_UNIT)) {
            const tokens = [...unit.matchAll(PAIR_TOKEN)];
            const texts = tokens.filter(([t, kind, , , a]) => kind === 'text' && a === undefined && repaints.has(t)).map(([t]) => t);
            const bgs = tokens.filter(([, kind, , , a]) => kind === 'bg' && a !== undefined).map(([b]) => b);
            for (const text of texts) {
                for (const bg of bgs) {
                    const where = `${f}:${raw.split('\n').findIndex((l) => l.includes(bg)) + 1}`;
                    if (!pairs.has(`${text} ${bg}`)) pairs.set(`${text} ${bg}`, { text, bg, where });
                }
            }
        }
    }
    return [...pairs.values()];
}

/** The opaque colour `bg` paints over `base` on light, or `undefined` when its shade is unknown. */
function tintOver(bg: string, base: string): string | undefined {
    const rule = BG_REPAINTS.get(bg);
    if (rule) return composite(rule.color, base, rule.alpha);
    const [, hue, shade, alpha] = /^bg-([a-z]+)-(\d+)\/(\d+)$/.exec(bg) ?? [];
    if (hue === undefined || shade === undefined || alpha === undefined) return undefined;
    const rawHex = RAW_TINT[`${hue}-${shade}`] ?? (shade === '500' ? TINT_500[hue] : undefined);
    return rawHex === undefined ? undefined : composite(rawHex, base, Number(alpha) / 100);
}

const PAIRS = tintPairs();
const PAIR_CASES = PAIRS.flatMap(({ text, bg, where }) =>
    SCHEMES.flatMap(({ name, surface, panel }) =>
        ([['--color-surface', surface], ['--color-panel', panel]] as const).flatMap(([baseName, base]) => {
            const tint = tintOver(bg, base);
            return tint === undefined ? [] : [[`${text} on ${bg}`, `${name} · ${baseName} (${where})`, defined(repaints.get(text), text), tint] as const];
        }),
    ),
);

describe('repainted raw text on the tint shipped beside it (ROK-2338)', () => {
    it('the scanner finds the role-chip, talent-pill and plan-status pairs and their tint repaints', () => {
        expect(PAIRS.map((p) => `${p.text} ${p.bg}`)).toEqual(
            expect.arrayContaining(['text-purple-300 bg-purple-600/30', 'text-purple-300 bg-purple-950/40', 'text-blue-300 bg-blue-500/15']),
        );
        expect(BG_REPAINTS.get('bg-purple-600/30'), 'no light `.bg-purple-600\\/30` tint repaint was parsed out of index.css').toBeDefined();
    });

    it('every paired tint has a light repaint or a known raw shade', () => {
        const unknown = PAIRS.filter((p) => tintOver(p.bg, '#ffffff') === undefined).map((p) => `${p.where} ${p.text} ${p.bg}`);
        expect(unknown, 'repaint these tints for light in index.css (`<hue>-100` at 0.6–0.7), or add their raw hex to RAW_TINT').toEqual([]);
    });

    it.each(PAIR_CASES)('light %s clears AA on %s', (pair, where, painted, bg) => {
        const ratio = contrastRatio(painted, bg);
        expect(ratio, `light ${pair} is ${ratio}:1 on ${where} (tint ${bg}) — needs ${AA_SMALL_TEXT}:1`).toBeGreaterThanOrEqual(AA_SMALL_TEXT);
    });
});

/**
 * The WoW item fallback tooltip keeps a fixed `bg-gray-900` (#111827) in every scheme, so the
 * light repaints of its raw hues would be ~1.7–2.7:1 there (gray-700, green-800, blue-700,
 * violet-700, yellow-800). A light-scoped `.bg-gray-900 .text-{hue}-400` rule per hue keeps the
 * dark shade inside it.
 */
const KEEP_DARK_HUES = ['gray-400', 'green-400', 'blue-400', 'purple-400', 'yellow-400'];
const GRAY_900 = '#111827';

function keepDarkRule(cls: string): RegExpExecArray | null {
    return new RegExp(`:is\\(([^()]*)\\)\\s+\\.bg-gray-900\\s+\\.text-${cls}\\s*\\{\\s*color:\\s*(#[0-9a-fA-F]{6})\\s*;?\\s*\\}`).exec(css);
}

describe('raw text on a fixed dark panel stays dark on light', () => {
    it.each(KEEP_DARK_HUES)('a light-scoped .bg-gray-900 .text-%s rule keeps it legible on #111827', (cls) => {
        const rule = keepDarkRule(cls);
        expect(rule, `no light-scoped \`.bg-gray-900 .text-${cls}\` keep-dark rule in index.css — the light repaint paints it on the dark tooltip`).not.toBeNull();
        const names = parseSchemeGroup(rule?.[1] ?? '')?.sort();
        expect(names, `the text-${cls} keep-dark rule is not scoped to exactly the light schemes`).toEqual(SCHEMES.map((s) => s.name).sort());
        const ratio = contrastRatio(rule?.[2] ?? '#000000', GRAY_900);
        expect(ratio, `keep-dark text-${cls} is ${ratio}:1 on ${GRAY_900} — needs ${AA_SMALL_TEXT}:1`).toBeGreaterThanOrEqual(AA_SMALL_TEXT);
    });

    it.each(KEEP_DARK_HUES)('the item fallback tooltip still paints text-%s inside a bg-gray-900 root', (cls) => {
        const src = stripCodeComments(readFileSync(join(SRC, 'plugins/wow/components/item-fallback-tooltip.tsx'), 'utf-8'));
        expect(src, 'the tooltip root no longer carries bg-gray-900 — re-check the keep-dark rules').toMatch(/className="[^"]*\bbg-gray-900\b/);
        expect(src, `the tooltip no longer uses text-${cls} — its keep-dark rule may be dead`).toMatch(new RegExp(`\\btext-${cls}\\b`));
    });
});
