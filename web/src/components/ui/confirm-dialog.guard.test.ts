/**
 * ROK-2344 — no native confirm() in `web/src`.
 *
 * The browser's confirm() is unthemed, blocks the main thread, and is a SILENT
 * NO-OP in embedded browser panes, webviews and PWAs that suppress it (UX
 * audit L14) — so a destructive action behind it silently never runs there.
 * Use `useConfirm()` (`components/ui/use-confirm.tsx`) instead.
 *
 * A bare `confirm(` call is allowed only in a file that binds its own
 * `confirm` — destructured from `useConfirm()` or a `confirm: ConfirmFn`
 * parameter. Any `window.` / `globalThis.` / `self.` reach is always refused.
 * Needles are ASSEMBLED FROM FRAGMENTS so this file never matches itself.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { stripComments } from '../../test/strip-comments';

/** Resolved from `process.cwd()` (vitest runs from `web/`). */
const SRC_DIR = join(process.cwd(), 'src');

const C = 'con' + 'firm';
const GLOBALS = '(?:window|globalThis|self)';
/** `window.confirm(`, `window?.confirm(`, `window['confirm']`. */
const GLOBAL_REACH = new RegExp(
    `${GLOBALS}\\s*(?:\\?\\.|\\.)\\s*${C}\\b|${GLOBALS}\\s*(?:\\?\\.)?\\[\\s*['"\`]${C}['"\`]\\s*\\]`,
);
/** A bare call, not a member of something else (`api.confirm(`) and not part of a longer name. */
const BARE_CALL = new RegExp(`(?<![\\w.$])${C}\\s*\\(`);
/** The file binds its own `confirm`: from `useConfirm()` or a `ConfirmFn` parameter. */
const LOCAL_BINDING = new RegExp(
    `\\{[^}]*\\b${C}\\b[^}]*\\}\\s*=\\s*use${'Confirm'}\\(\\)|\\b${C}\\s*:\\s*${'Confirm'}Fn\\b`,
);

function isTestPath(rel: string): boolean {
    return /\.(test|spec)\.tsx?$/.test(rel) || rel.startsWith('test' + '/') || rel.includes('/__tests__/');
}

/** Every non-test `.ts` / `.tsx` under `web/src`, as paths relative to it. */
function sourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...sourceFiles(full));
        else if (/\.tsx?$/.test(entry.name)) out.push(relative(SRC_DIR, full));
    }
    return out.filter((rel) => !isTestPath(rel));
}

function usesNativeConfirm(code: string): boolean {
    if (GLOBAL_REACH.test(code)) return true;
    return BARE_CALL.test(code) && !LOCAL_BINDING.test(code);
}

function findNativeConfirms(files: string[], read: (rel: string) => string): string[] {
    return files.filter((rel) => usesNativeConfirm(stripComments(read(rel))));
}

describe('no native confirm() (ROK-2344)', () => {
    it('scans a meaningful number of source files', () => {
        expect(sourceFiles(SRC_DIR).length).toBeGreaterThan(200);
    });

    it('no source file calls the browser confirm()', () => {
        const read = (rel: string) => readFileSync(join(SRC_DIR, rel), 'utf8');
        expect(findNativeConfirms(sourceFiles(SRC_DIR), read)).toEqual([]);
    });

    it('flags native calls and allows useConfirm, members and comments', () => {
        const hook = `const { ${C}, ${C}Dialog } = use${'Confirm'}();`;
        const fixtures: Record<string, string> = {
            'bad-bare.ts': `if (!${C}('Sure?')) return;`,
            'bad-window.ts': `if (window.${C}('Sure?')) go();`,
            'bad-globalthis.ts': `globalThis.${C}('Sure?');`,
            'bad-optional.ts': `window?.${C}('Sure?');`,
            'bad-bracket.ts': `window['${C}']('Sure?');`,
            'bad-alias.ts': `const ask = window.${C}; ask('Sure?');`,
            'bad-window-with-hook.ts': `${hook}\nwindow.${C}('Sure?');`,
            'ok-hook.ts': `${hook}\nif (!(await ${C}({ title: 'x', message: 'y' }))) return;`,
            'ok-param.ts': `async function clear(${C}: ${'Confirm'}Fn) { await ${C}({ title: 'x', message: 'y' }); }`,
            'ok-member.ts': `await api.${C}(id);`,
            'ok-longer-name.ts': `re${C}(id); ${C}Delete(id);`,
            'ok-comment.ts': `// ${C}('Sure?')\nconst x = 1;`,
        };
        expect(findNativeConfirms(Object.keys(fixtures), (rel) => fixtures[rel] ?? '')).toEqual([
            'bad-bare.ts',
            'bad-window.ts',
            'bad-globalthis.ts',
            'bad-optional.ts',
            'bad-bracket.ts',
            'bad-alias.ts',
            'bad-window-with-hook.ts',
        ]);
    });
});
