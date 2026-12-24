// rl-infra autodeploy — dashboard banner (autodeploy-banner.js) + wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autodeployBanner, readAutodeployStatus, HELD_WARN_MS, BEHIND_WARN_MS } from '../autodeploy-banner.js';

const DASH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-04T12:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString();

test('no banner when deployed / up to date / absent', () => {
  assert.equal(autodeployBanner(null, NOW), null);
  assert.equal(autodeployBanner({ state: 'deployed', paused: false }, NOW), null);
  assert.equal(autodeployBanner({ state: 'up_to_date', behind: false, paused: false }, NOW), null);
});

test('rolled_back and failed_rollback_failed are danger banners naming the sha', () => {
  const rb = autodeployBanner({ state: 'rolled_back', last_failed_sha: 'bbbbbbbbbbbb', deployed_sha: 'aaaaaaaaaaaa' }, NOW);
  assert.equal(rb.level, 'danger');
  assert.match(rb.text, /bbbbbbbbb.*rolled back to aaaaaaaaa/);
  const rf = autodeployBanner({ state: 'failed_rollback_failed', last_failed_sha: 'ccccccccccc', paused: true }, NOW);
  assert.equal(rf.level, 'danger');
  assert.match(rf.text, /rollback failed too/);
});

test('pre-check failure and pause are warnings', () => {
  assert.equal(autodeployBanner({ state: 'failed', held_reason: 'precheck_compose', last_failed_sha: 'd' }, NOW).level, 'warn');
  assert.match(autodeployBanner({ state: 'held', paused: true, state_since: ago(0) }, NOW).text, /paused/);
});

test('held / behind only after their thresholds', () => {
  const held = (ms) => autodeployBanner({ state: 'held', held_reason: 'busy:task:x', state_since: ago(ms) }, NOW);
  assert.equal(held(HELD_WARN_MS - 60_000), null);
  assert.match(held(HELD_WARN_MS + 60_000).text, /held for 6h \(busy:task:x\)/);
  const behind = (ms) => autodeployBanner({ state: 'up_to_date', behind: true, behind_since: ago(ms), deployed_sha: 'a', target_sha: 'b' }, NOW);
  assert.equal(behind(BEHIND_WARN_MS - 60_000), null);
  assert.match(behind(BEHIND_WARN_MS + 60_000).text, /behind main for 24h/);
});

test('readAutodeployStatus: absent → null, malformed → paused-only, valid → merged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rl-ad-banner-'));
  try {
    assert.equal(await readAutodeployStatus(dir), null);
    await mkdir(join(dir, 'autodeploy'));
    await writeFile(join(dir, 'autodeploy', 'status.json'), '{nope');
    assert.equal(await readAutodeployStatus(dir), null);
    await writeFile(join(dir, 'autodeploy', 'paused'), '');
    assert.deepEqual(await readAutodeployStatus(dir), { paused: true });
    await writeFile(join(dir, 'autodeploy', 'status.json'), JSON.stringify({ state: 'deployed' }));
    assert.deepEqual(await readAutodeployStatus(dir), { state: 'deployed', paused: true });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('wiring: /api/state carries the banner; compose mounts the module; page has the slot', async () => {
  const server = await readFile(join(DASH, 'server.js'), 'utf-8');
  assert.ok(server.includes('autodeploy_banner: autodeployBanner(autodeploy)'));
  const compose = await readFile(join(DASH, '..', 'docker-compose.yml'), 'utf-8');
  assert.ok(compose.includes('- ./dashboard/autodeploy-banner.js:/app/autodeploy-banner.js:ro'));
  const html = await readFile(join(DASH, 'public', 'index.html'), 'utf-8');
  assert.ok(html.includes('id="autodeploy-banner"'));
  const app = await readFile(join(DASH, 'public', 'app.js'), 'utf-8');
  assert.ok(app.includes('renderAutodeployBanner(data.autodeploy_banner)'));
});

test('an open failure keeps its banner after the state moves on (review M3)', () => {
  const lf = (state) => ({ at: ago(60 * 60 * 1000), state, reason: 'deploy_failed', sha: 'bbbbbbbbbbbb' });
  const rb = autodeployBanner({ state: 'held', held_reason: 'previous_attempt_failed', state_since: ago(0), failure_open: true, last_failure: lf('rolled_back') }, NOW);
  assert.equal(rb.level, 'danger');
  assert.match(rb.text, /rolled back/);
  const rf = autodeployBanner({ state: 'paused', paused: true, failure_open: true, last_failure: lf('failed_rollback_failed') }, NOW);
  assert.equal(rf.level, 'danger');
  assert.match(rf.text, /rollback failed too/);
  // closed by a later good deploy or an ack → back to the normal rules
  assert.equal(autodeployBanner({ state: 'held', held_reason: 'previous_attempt_failed', state_since: ago(0), failure_open: false, last_failure: lf('rolled_back') }, NOW), null);
});

test('outstanding manual follow-ups are shown until acknowledged (review M3)', () => {
  const b = autodeployBanner({ state: 'up_to_date', behind: false, manual_followups: ['rebuild runner image'] }, NOW);
  assert.equal(b.level, 'warn');
  assert.match(b.text, /rebuild runner image/);
  assert.equal(autodeployBanner({ state: 'up_to_date', behind: false, manual_followups: [] }, NOW), null);
});
