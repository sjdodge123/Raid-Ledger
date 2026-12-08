/**
 * bundle-never-eager.mjs — ROK-2388 "never eager" guard, run by
 * `scripts/check-bundle-size.mjs`.
 *
 * Some chunks must never load on every page (e.g. `calendar-vendor`: only the
 * calendar and chart routes need it). A size budget cannot catch one of them
 * turning eager — it is usually smaller than the slack in `totalInitial` — so
 * this names the regression directly. A chunk or stylesheet whose
 * hash-stripped name is in `budgets.neverEager` is a violation when:
 *   - index.html modulepreloads it or links it as a stylesheet; or
 *   - it is in the STATIC import closure of a chunk every page loads: the
 *     chunks index.html loads, plus the chunks named in `budgets.eagerRoots`
 *     (`app-entry`, which the entry imports dynamically on every page).
 * Dynamic `import()` targets and `__vite__mapDeps` preload lists do not count:
 * those load only when that route opens.
 */
import fs from 'node:fs';
import path from 'node:path';

/** `import … from "./x.js"`, `export … from "./x.js"` and `import "./x.js"`. */
const STATIC_IMPORT = /(?:\bfrom|\bimport)\s*["']\.\/([^"'/]+\.js)["']/g;

/** `name-AbCd12_-.js` / `.css` → `name` (rolldown's 8-char base64url hash). */
export function assetStableName(file) {
  return file.replace(/-[A-Za-z0-9_-]{8}\.(?:js|css)$/, '').replace(/\.(?:js|css)$/, '');
}

/** The same-directory chunks a chunk's source imports statically. */
export function staticImports(source) {
  return [...source.matchAll(STATIC_IMPORT)].map((m) => m[1]);
}

/**
 * Every chunk reachable from `roots` through static imports, mapped to the
 * chunk that first imported it (`null` for a root).
 */
export function staticClosure(assetsDir, roots) {
  const via = new Map(roots.map((r) => [r, null]));
  const queue = [...roots];
  while (queue.length) {
    const file = queue.shift();
    const full = path.join(assetsDir, file);
    if (!fs.existsSync(full)) continue;
    for (const dep of staticImports(fs.readFileSync(full, 'utf8'))) {
      if (via.has(dep)) continue;
      via.set(dep, file);
      queue.push(dep);
    }
  }
  return via;
}

function chainOf(via, file) {
  const chain = [file];
  for (let at = via.get(file); at; at = via.get(at)) chain.unshift(at);
  return chain.join(' -> ');
}

/** A `neverEager` / `eagerRoots` name that matches no `.js` asset (a rename would silently disable the guard). */
function unmatchedNames(jsFiles, budgets) {
  const names = new Set(jsFiles.map(assetStableName));
  const missing = (list, label) => (list ?? []).filter((n) => !names.has(n)).map((n) => `${label} "${n}"`);
  return [...missing(budgets.neverEager, 'neverEager'), ...missing(budgets.eagerRoots, 'eagerRoots')];
}

/**
 * Checks `assetsDir` against `budgets.neverEager`. `eager` / `css` are what
 * index.html loads (from parseIndexHtml). Returns `{ violations, unmatched }`:
 * one message per offending file, and the config names that matched nothing.
 */
export function checkNeverEager(assetsDir, { eager, css }, budgets) {
  const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  // Before the early return: a stale `eagerRoots` name is reported even when
  // `neverEager` is empty (ROK-2435 review).
  const unmatched = unmatchedNames(jsFiles, budgets);
  const banned = new Set(budgets.neverEager ?? []);
  if (!banned.size) return { violations: [], unmatched };
  const isBanned = (f) => banned.has(assetStableName(f));
  const rootNames = new Set(budgets.eagerRoots ?? []);
  const roots = [...eager, ...jsFiles.filter((f) => rootNames.has(assetStableName(f)) && !eager.includes(f))];
  const via = staticClosure(assetsDir, roots);
  const violations = [
    ...css.filter(isBanned).map((f) => `${f} is linked as a stylesheet by index.html`),
    ...eager.filter(isBanned).map((f) => `${f} is modulepreloaded by index.html`),
    ...[...via.keys()].filter((f) => isBanned(f) && !eager.includes(f))
      .map((f) => `${f} is statically imported by a chunk every page loads (${chainOf(via, f)})`),
  ];
  return { violations, unmatched };
}
