import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AA_SMALL_TEXT, composite, contrastRatio, stripComments } from './wcag-contrast';
import { defined } from '../test/defined';

/**
 * Dark-family muted text guard (ROK-2445).
 *
 * `text-muted` is the most common text tier (~1,750 uses), so a scheme whose
 * `--color-muted` misses AA on its own surface or panel fails app-wide. Bloodmoon
 * shipped `#9E6060` at 3.62:1 on panel; operator ruling 2026-12-08 lifted it to
 * `#B48383`, which also clears its overlay and the warning/danger `/10` alert tints.
 * Every dark scheme is held at AA on surface and panel; bloodmoon additionally on
 * overlay and both tints. The light family is not covered here (`faint-decorative.guard`
 * pins quest-log's muted only).
 *
 * Also pins the light roster "Unassigned" bar text to the muted token — it was a
 * hardcoded `#64748b` at 3.98–4.00:1 on the light "+N" disc.
 */

const css = stripComments(readFileSync(resolve(__dirname, '../index.css'), 'utf-8'));
const barCss = stripComments(readFileSync(resolve(__dirname, '../components/roster/UnassignedBar.css'), 'utf-8'));

const DARK_SCHEMES = ['space', 'underwater', 'obsidian', 'ember', 'arctic', 'bloodmoon', 'forest', 'fel'] as const;

/** First `selector { … }` block that declares `--color-{name}` as a 6-digit hex. */
function hexIn(selector: string, name: string): string | undefined {
    const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const block of css.matchAll(new RegExp(`(?:^|[\\s}])${esc}\\s*\\{([^}]*)\\}`, 'g'))) {
        const body = block[1] ?? '';
        const hex = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(body);
        if (hex) return defined(hex[1], `--color-${name} hex`).toLowerCase();
        if (new RegExp(`--color-${name}\\s*:`).test(body)) {
            throw new Error(`${selector} declares --color-${name} but not as a 6-digit hex; extend this guard rather than let it fall back`);
        }
    }
    return undefined;
}

/** A dark scheme's token: its own block, else the `@theme` dark default. */
function token(scheme: string, name: string): string {
    const value = (scheme === 'default-dark' ? undefined : hexIn(`[data-scheme="${scheme}"]`, name)) ?? hexIn('@theme', name);
    if (value === undefined) throw new Error(`--color-${name} not declared for ${scheme}`);
    return value;
}

describe('dark-family --color-muted is AA (ROK-2445)', () => {
    it.each(['default-dark', ...DARK_SCHEMES])('%s muted clears 4.5:1 on surface and panel', (scheme) => {
        const muted = token(scheme, 'muted');
        for (const bg of ['surface', 'panel']) {
            const ratio = contrastRatio(muted, token(scheme, bg));
            expect(ratio, `${scheme} muted ${muted} on ${bg} ${token(scheme, bg)} = ${ratio}:1`).toBeGreaterThanOrEqual(AA_SMALL_TEXT);
        }
    });

    it('bloodmoon muted also clears overlay and the warning/danger /10 tints on panel', () => {
        const muted = token('bloodmoon', 'muted');
        const panel = token('bloodmoon', 'panel');
        const backgrounds: Record<string, string> = {
            overlay: token('bloodmoon', 'overlay'),
            'warning/10 on panel': composite(token('bloodmoon', 'warning'), panel, 0.1),
            'danger/10 on panel': composite(token('bloodmoon', 'danger'), panel, 0.1),
        };
        for (const [label, bg] of Object.entries(backgrounds)) {
            const ratio = contrastRatio(muted, bg);
            expect(ratio, `bloodmoon muted ${muted} on ${label} ${bg} = ${ratio}:1`).toBeGreaterThanOrEqual(AA_SMALL_TEXT);
        }
    });
});

describe('light roster Unassigned bar text is tokenised (ROK-2445)', () => {
    it.each(['label', 'overflow'])('.unassigned-bar__%s light override paints var(--color-muted)', (part) => {
        const rule = new RegExp(`\\[data-scheme="celestial"\\]\\)\\s*\\.unassigned-bar__${part}\\s*\\{([^}]*)\\}`).exec(barCss);
        const body = rule === null ? '' : defined(rule[1], 'rule body');
        const color = /(?:^|[\s;])color:\s*([^;]+);/.exec(body);
        const painted = color === null ? 'no light colour override found' : defined(color[1], 'colour value').trim();
        expect(painted, `.unassigned-bar__${part} light colour`).toBe('var(--color-muted)');
    });
});
