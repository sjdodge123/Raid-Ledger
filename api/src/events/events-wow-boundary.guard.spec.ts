/**
 * ROK-2333 boundary guard: core characters and events code reaches the WoW
 * plugin only through plugin-host extension points (CHARACTER_SYNC and
 * friends), never by importing `plugins/wow-common` internals. A WoW rule
 * that core needs belongs on an adapter method, resolved through
 * PluginRegistryService — so an inactive plugin's behaviour does not run
 * (ROK-1969). Modelled on web/src/test/pelican-core-boundary.guard.test.ts.
 *
 * Overlaps the eslint `rl-plugin-boundary/deep-import` rule (ROK-2366) on
 * purpose: that rule reads `api/plugin-boundary-allowlist.json`, which a PR
 * can grow, while this guard's allowlist is empty and stays empty for these
 * trees. `characters/characters-wow-boundary.guard.spec.ts` (ROK-1733) is the
 * separate Forever-token guard.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { stripComments } from '../common/testing/strip-comments';

const API_SRC = join(__dirname, '..');

/** Core trees scanned; specs are exempt (they may seed WoW fixtures). */
const ROOTS: readonly string[] = ['characters', 'events'];

/** An import specifier that names a WoW plugin folder. */
const WOW_PLUGIN_SPECIFIER = /(^|\/)plugins\/wow-common(\/|$)/;

/** Path relative to api/src -> reason. Keep empty: core has no exceptions. */
export const ALLOWLIST: Readonly<Record<string, string>> = {};

const IMPORT_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"`]([^'"`]+)['"`]/gm;

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) listSourceFiles(full, out);
    else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts'))
      out.push(full);
  }
  return out;
}

function coreSourceFiles(): string[] {
  return ROOTS.flatMap((root) => listSourceFiles(join(API_SRC, root)));
}

/** The WoW-plugin import specifiers in `source`, comments ignored. */
function wowPluginImports(source: string): string[] {
  const specifiers = [...stripComments(source).matchAll(IMPORT_SPECIFIER)];
  return specifiers
    .map((match) => match[1] ?? '')
    .filter((spec) => WOW_PLUGIN_SPECIFIER.test(spec));
}

describe('core characters/events ↔ WoW plugin import boundary (ROK-2333)', () => {
  it('detects static, dynamic, require and side-effect imports', () => {
    const source = [
      "import { a } from '../plugins/wow-common/manifest';",
      "const b = await import('../plugins/wow-common/blizzard.constants');",
      "const c = require('../../plugins/wow-common');",
      "import '../plugins/wow-common/register';",
    ].join('\n');
    expect(wowPluginImports(source)).toEqual([
      '../plugins/wow-common/manifest',
      '../plugins/wow-common/blizzard.constants',
      '../../plugins/wow-common',
      '../plugins/wow-common/register',
    ]);
  });

  it('ignores commented imports and host-API imports', () => {
    const source = [
      "// import { a } from '../plugins/wow-common/manifest';",
      "/* import '../plugins/wow-common'; */",
      "import { EXTENSION_POINTS } from '../plugins/plugin-host/extension-points';",
      "import { x } from '../plugins/wow-commonality';",
    ].join('\n');
    expect(wowPluginImports(source)).toEqual([]);
  });

  it('scans a non-empty set of core files', () => {
    expect(coreSourceFiles().length).toBeGreaterThan(20);
  });

  it('no core characters/events file imports WoW plugin internals', () => {
    const offenders: string[] = [];
    for (const file of coreSourceFiles()) {
      const rel = relative(API_SRC, file);
      if (ALLOWLIST[rel]) continue;
      const hits = wowPluginImports(readFileSync(file, 'utf8'));
      if (hits.length) offenders.push(`${rel}: ${hits.join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('every allowlist entry still matches (no stale exceptions)', () => {
    const stale = Object.keys(ALLOWLIST).filter(
      (rel) =>
        wowPluginImports(readFileSync(join(API_SRC, rel), 'utf8')).length === 0,
    );
    expect(stale).toEqual([]);
  });
});
