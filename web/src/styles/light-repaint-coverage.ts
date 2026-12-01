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
 * One Tailwind variant prefix: `hover:`, `sm:`, `group-hover/card:`, `data-[state=open]:`,
 * `[&>svg]:`. A variant the pattern did not know would drop off the match and the use would
 * pass as the plain class.
 */
const VARIANT = '(?:[\\w-]+(?:\\[[^\\]\\s]*\\])?(?:\\/[\\w-]+)?|\\[[^\\]\\s]+\\]):';

/**
 * `[variant:][!]text-{hue}-{shade}[/alpha][!]` as written in markup. Shades 50–600 are
 * dark-first: pale enough to read on a dark panel, too pale (~1.4–3.5:1) on a light one. The
 * important `!` stays part of the class, so `text-red-400!` needs its own repaint.
 */
const TEXT_CLASS = new RegExp(
    `(?<![\\w!-])((?:${VARIANT})*)!?text-(${HUES})-(\\d{2,3})(?:\\/(\\d{1,3}))?!?(?![\\w!-])`,
    'g',
);

/** Highest shade that is still dark-first; 700+ already reads on a light surface. */
export const MAX_DARK_FIRST_SHADE = 600;

/** Raw neutral chrome that has a token instead: dark bars/discs (`bg-zinc-800`) and SVG neutrals. */
export const RAW_NEUTRAL_CHROME = new RegExp(
    `(?<![\\w-])(?:${VARIANT})*(?:bg-(?:zinc|slate|neutral|stone)-(?:700|800|900|950)|(?:fill|stroke)-(?:slate|gray|zinc|neutral|stone)-\\d{2,3})(?:\\/\\d{1,3})?(?![\\w-])`,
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

/**
 * Selectors whose repaint deliberately keeps a dark shade (cover art, the fixed-dark tooltip).
 * `[-]` keeps the literal overlay class name out of this scanner's source, so
 * `badge-overlay-art-only.guard` (which flags components that opt out of the light repaint) does
 * not count this tooling file as a component.
 */
const KEEP_DARK_CONTEXT = /\.badge[-]overlay|\.bg-gray-900/;
const LIGHT_PREFIX = /^:is\(([^()]*)\)\s+(.+)$/s;
/**
 * The subject a light rule repaints everywhere: one class, optionally `:hover`, optionally under
 * `.group:hover`. A context rule (`.bg-panel .text-amber-300`) repaints only inside that context,
 * so it does not count as covering the class.
 */
const SUBJECT = /^(?:\.group:hover\s+)?\.((?:\\.|[\w-])+)(?::hover)?$/;

/** Split a selector list on its top-level commas (not the ones inside `:is(...)`). */
function selectorList(selector: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < selector.length; i++) {
        const ch = selector[i];
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        else if (ch === ',' && depth === 0) {
            out.push(selector.slice(start, i));
            start = i + 1;
        }
    }
    return [...out, selector.slice(start)].map((s) => s.trim());
}

/** The markup class one selector repaints under exactly the light scheme set, or null. */
function repaintedSubject(selector: string, lightSchemes: string[]): string | null {
    const m = LIGHT_PREFIX.exec(selector);
    const names = m?.[1] === undefined ? null : parseSchemeGroup(m[1]);
    const rest = m?.[2]?.trim();
    if (!names || rest === undefined || KEEP_DARK_CONTEXT.test(rest)) return null;
    if (names.length !== lightSchemes.length || !lightSchemes.every((s) => names.includes(s))) return null;
    const subject = SUBJECT.exec(rest)?.[1];
    return subject === undefined ? null : subject.replace(/\\/g, '');
}

/**
 * Every class (as written in markup: `hover:text-violet-300`, `text-red-400/60`) that a
 * `color:` rule scoped to exactly the light scheme set repaints. Keep-dark and context rules
 * are skipped.
 */
export function lightRepaintedClasses(css: string, lightSchemes: string[]): Set<string> {
    const out = new Set<string>();
    for (const [, rawSelector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (rawSelector === undefined || body === undefined || !/(?:^|[\s;{])color:/.test(body)) continue;
        for (const selector of selectorList(rawSelector.trim())) {
            const subject = repaintedSubject(selector, lightSchemes);
            if (subject !== null) out.add(subject);
        }
    }
    return out;
}

/** The uses whose exact class (variant and alpha included) has no light repaint. */
export function unrepainted(uses: ClassUse[], repainted: Set<string>): ClassUse[] {
    return uses.filter((u) => !repainted.has(u.cls));
}
