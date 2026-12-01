/**
 * Static coverage check for the light colour family (ROK-2338).
 *
 * Pure string work over `index.css` and markup source — no DOM, no browser. Kept out of the
 * guard so it can be unit-tested against hand-written CSS and markup (including a miss).
 */
import { parseSchemeGroup } from './light-scheme-css';

/** Every Tailwind palette hue, accents and neutrals. */
const HUES =
    'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';

/**
 * `[variant:]text-{hue}-{shade}[/alpha]` as written in markup. Shades 50–600 are dark-first:
 * pale enough to read on a dark panel, too pale (~1.4–3.5:1) on a light one.
 */
const TEXT_CLASS = new RegExp(`(?<![\\w-])((?:[a-z-]+:)*)text-(${HUES})-(\\d{2,3})(?:\\/(\\d{1,3}))?(?![\\w-])`, 'g');

/** Highest shade that is still dark-first; 700+ already reads on a light surface. */
export const MAX_DARK_FIRST_SHADE = 600;

/** Raw neutral chrome that has a token instead: dark bars/discs (`bg-zinc-800`) and SVG neutrals. */
export const RAW_NEUTRAL_CHROME = new RegExp(
    `(?<![\\w-])(?:[a-z-]+:)*(?:bg-(?:zinc|slate|neutral|stone)-(?:700|800|900|950)|(?:fill|stroke)-(?:slate|gray|zinc|neutral|stone)-\\d{2,3})(?:\\/\\d{1,3})?(?![\\w-])`,
    'g',
);

/** One raw class found in a source file. */
export interface ClassUse {
    file: string;
    line: number;
    cls: string;
}

function lineOf(src: string, index: number): number {
    return src.slice(0, index).split('\n').length;
}

/** Every dark-first raw-hue text class in one (comment-stripped) source file. */
export function darkFirstTextUses(file: string, src: string): ClassUse[] {
    return [...src.matchAll(TEXT_CLASS)].flatMap((m) => {
        const shade = Number(m[3]);
        if (shade > MAX_DARK_FIRST_SHADE) return [];
        return [{ file, line: lineOf(src, m.index ?? 0), cls: m[0] }];
    });
}

/** Every raw neutral chrome class (`bg-zinc-800`, `fill-slate-700` …) in one source file. */
export function rawNeutralChromeUses(file: string, src: string): ClassUse[] {
    return [...src.matchAll(RAW_NEUTRAL_CHROME)].map((m) => ({ file, line: lineOf(src, m.index ?? 0), cls: m[0] }));
}

/** Selectors whose repaint deliberately keeps a dark shade (cover art, the fixed-dark tooltip). */
const KEEP_DARK_CONTEXT = /\.badge-overlay|\.bg-gray-900/;
const LIGHT_PREFIX = /^:is\(([^()]*)\)\s+(.+)$/s;
const CLASS_TOKEN = /\.((?:\\.|[\w-])+)/g;

/**
 * Every class (as written in markup: `hover:text-violet-300`, `text-red-400/60`) that a
 * `color:` rule scoped to exactly the light scheme set repaints. Keep-dark rules are skipped.
 */
export function lightRepaintedClasses(css: string, lightSchemes: string[]): Set<string> {
    const out = new Set<string>();
    for (const [, rawSelector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (rawSelector === undefined || body === undefined || !/(?:^|[\s;{])color:/.test(body)) continue;
        const m = LIGHT_PREFIX.exec(rawSelector.trim());
        const names = m?.[1] === undefined ? null : parseSchemeGroup(m[1]);
        const rest = m?.[2];
        if (!names || rest === undefined || KEEP_DARK_CONTEXT.test(rest)) continue;
        if (names.length !== lightSchemes.length || !lightSchemes.every((s) => names.includes(s))) continue;
        for (const [, token] of rest.matchAll(CLASS_TOKEN)) if (token) out.add(token.replace(/\\/g, ''));
    }
    return out;
}

/** The uses whose exact class (variant and alpha included) has no light repaint. */
export function unrepainted(uses: ClassUse[], repainted: Set<string>): ClassUse[] {
    return uses.filter((u) => !repainted.has(u.cls));
}
