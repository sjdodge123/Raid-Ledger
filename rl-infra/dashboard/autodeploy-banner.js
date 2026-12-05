// rl-infra autodeploy (design §3.4) — dashboard banner. The VM-side
// autodeploy writes /state/autodeploy/status.json; this turns it into one
// operator-facing line, or null when nothing needs attention.
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const HOUR_MS = 60 * 60 * 1000;
export const HELD_WARN_MS = 6 * HOUR_MS;
export const BEHIND_WARN_MS = 24 * HOUR_MS;

const short = (sha) => (typeof sha === 'string' && sha ? sha.slice(0, 9) : 'unknown');
const ageMs = (iso, nowMs) => {
  const t = Date.parse(iso ?? '');
  return Number.isFinite(t) ? nowMs - t : 0;
};
const hours = (ms) => Math.floor(ms / HOUR_MS);

// Reads status.json + the pause file. null when the autodeploy never ran.
export const readAutodeployStatus = async (stateDir) => {
  const dir = join(stateDir, 'autodeploy');
  let status = null;
  try {
    const parsed = JSON.parse(await readFile(join(dir, 'status.json'), 'utf-8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) status = parsed;
  } catch { /* absent or malformed → treated as never ran */ }
  let paused = false;
  try { await stat(join(dir, 'paused')); paused = true; } catch { /* not paused */ }
  if (!status && !paused) return null;
  return { ...(status ?? {}), paused };
};

const ACK_HINT = 'To dismiss: echo <sha> > state/autodeploy/failure-ack.';

// A failure that is still open (no good deploy since, not acknowledged)
// keeps its banner on later ticks, when `state` has moved on to held/paused
// (review M3). Uses the persisted last_failure, not the current state.
const openFailureBanner = (s) => {
  const f = s.last_failure;
  if (s.failure_open !== true || !f || typeof f !== 'object') return null;
  if (f.state === 'failed_rollback_failed') {
    return { level: 'danger', text: `Autodeploy of ${short(f.sha)} failed and the rollback failed too. The fleet may be broken; autodeploy is paused. Fix it on the VM, then delete state/autodeploy/paused. ${ACK_HINT}` };
  }
  if (f.state === 'rolled_back') {
    return { level: 'danger', text: `Autodeploy of ${short(f.sha)} failed its health check and was rolled back. That commit will not be retried; merge a fix to main. ${ACK_HINT}` };
  }
  if (f.state === 'failed') {
    return { level: 'warn', text: `Autodeploy of ${short(f.sha)} failed a pre-check${f.reason ? ` (${f.reason})` : ''}. Nothing was changed; that commit will not be retried. ${ACK_HINT}` };
  }
  return null;
};

// Follow-ups the autodeploy never runs itself; listed until the operator
// deletes state/autodeploy/followups (or the line).
const followupsBanner = (s) => {
  const list = Array.isArray(s.manual_followups) ? s.manual_followups.filter((x) => typeof x === 'string' && x) : [];
  if (list.length === 0) return null;
  return { level: 'warn', text: `Autodeploy follow-ups to do by hand: ${list.join('; ')}. When done, delete state/autodeploy/followups.` };
};

// → { level: 'danger' | 'warn', text } or null.
export const autodeployBanner = (s, nowMs = Date.now()) => {
  if (!s || typeof s !== 'object') return null;
  const reason = s.held_reason ? ` (${s.held_reason})` : '';
  if (s.state === 'failed_rollback_failed') {
    return { level: 'danger', text: `Autodeploy of ${short(s.last_failed_sha ?? s.target_sha)} failed and the rollback failed too. The fleet may be broken; autodeploy is paused. Fix it on the VM, then delete state/autodeploy/paused.` };
  }
  if (s.state === 'rolled_back') {
    return { level: 'danger', text: `Autodeploy of ${short(s.last_failed_sha)} failed its health check and was rolled back to ${short(s.deployed_sha)}. That commit will not be retried; merge a fix to main.` };
  }
  if (s.state === 'failed') {
    return { level: 'warn', text: `Autodeploy of ${short(s.last_failed_sha)} failed a pre-check${reason}. Nothing was changed; that commit will not be retried.` };
  }
  const open = openFailureBanner(s);
  if (open) return open;
  if (s.paused) {
    return { level: 'warn', text: 'Autodeploy is paused (state/autodeploy/paused exists). The fleet will not pick up rl-infra changes from main.' };
  }
  const since = ageMs(s.state_since, nowMs);
  if ((s.state === 'held' || s.state === 'error') && since > HELD_WARN_MS) {
    return { level: 'warn', text: `Autodeploy has been ${s.state === 'held' ? 'held' : 'failing to check main'} for ${hours(since)}h${reason}.` };
  }
  const behind = ageMs(s.behind_since, nowMs);
  if (s.behind === true && behind > BEHIND_WARN_MS) {
    return { level: 'warn', text: `The fleet has been behind main for ${hours(behind)}h (deployed ${short(s.deployed_sha)}, main ${short(s.target_sha)}).` };
  }
  return followupsBanner(s);
};
