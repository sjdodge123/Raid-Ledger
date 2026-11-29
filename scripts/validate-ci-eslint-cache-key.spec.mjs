// node:test spec for validate-ci.sh's ESLint cache key (ROK-2381 #56). The web
// and test-bot lint replay cached verdicts from a folder named after a hash of
// the lint inputs ESLint's own config hash does not see: the lockfiles (plugin
// and parser versions), the config files and the local rule source. The key's
// `find` drops an unmatched path silently, so a renamed or moved input would
// quietly fall out of the key and a rule edit could replay a stale clean.
// What must never drift:
//   * the key's input list equals the CI cache key's hashFiles list,
//   * every input below exists, and changing any one of them changes the key.
// The function is extracted rather than sourced: validate-ci.sh runs its main
// flow on source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = readFileSync(join(ROOT, 'scripts', 'validate-ci.sh'), 'utf8');
const CI = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');

// The flat configs the cached lint steps load, plus the rule source the
// reviewer named. Every relative import of a config is added below.
const CONFIGS = ['web/eslint.config.js', 'tools/test-bot/eslint.config.js'];
const FIXED = ['package-lock.json', 'tools/test-bot/package-lock.json', 'eslint-rules/plugin-boundary.mjs'];

function keyFn() {
  const start = SCRIPT.indexOf('_eslint_cache_dir() {');
  const end = SCRIPT.indexOf('\n}\n', start);
  assert.ok(start >= 0 && end > start, '_eslint_cache_dir not found');
  return SCRIPT.slice(start, end + 3);
}

function localImports(config) {
  const src = readFileSync(join(ROOT, config), 'utf8');
  return [...src.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)]
    .map((m) => relative(ROOT, resolve(ROOT, dirname(config), m[1] ?? '')));
}

const inputs = () => [...new Set([...FIXED, ...CONFIGS, ...CONFIGS.flatMap(localImports)])];

function keyIn(root) {
  const prog = `set -euo pipefail\nREPO_ROOT=${JSON.stringify(root)}\n${keyFn()}\n_eslint_cache_dir\n`;
  const res = spawnSync('bash', ['-c', prog], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trim().replace(/\/$/, '').split('/').at(-1);
}

test('key inputs equal the CI eslint cache key hashFiles list', () => {
  const fn = keyFn();
  const findArgs = fn.slice(fn.indexOf('{ find ') + 7, fn.indexOf(' -type f'))
    .replace(/\\\n/g, ' ').split(/\s+/).filter(Boolean)
    .map((p) => (p === 'eslint-rules' ? 'eslint-rules/**' : p));
  const ci = CI.match(/key: \$\{\{ runner\.os \}\}-eslint-\$\{\{ hashFiles\(([^)]*)\)/)?.[1];
  assert.ok(ci, 'CI eslint cache key not found');
  const ciArgs = [...ci.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...findArgs].sort(), [...ciArgs].sort());
});

test('every lint input exists and changing it changes the key', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'rl-eslint-key-'));
  try {
    for (const f of inputs()) {
      assert.ok(existsSync(join(ROOT, f)), `lint input ${f} is missing: update the cache key and this spec`);
      mkdirSync(join(tmp, dirname(f)), { recursive: true });
      copyFileSync(join(ROOT, f), join(tmp, f));
    }
    const base = keyIn(tmp);
    assert.equal(keyIn(tmp), base, 'key must be stable for unchanged inputs');
    for (const f of inputs()) {
      appendFileSync(join(tmp, f), '\n// changed\n');
      assert.notEqual(keyIn(tmp), base, `changing ${f} must change the eslint cache key`);
      copyFileSync(join(ROOT, f), join(tmp, f));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
