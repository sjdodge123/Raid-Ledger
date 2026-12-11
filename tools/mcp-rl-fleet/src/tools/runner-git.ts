// ROK-1362 — runner slot resolution + git re-scaffold, extracted from
// validate-ci.ts so that file stays under the 300-line cap and these helpers
// are independently testable + reusable (rl_run_on_runner's >120s task-route
// reuses resolveSlot for the --slot watchdog flag).

import { execFile, execFileSync } from 'node:child_process';
import { shellQuote } from '../exec.js';

export function execFileP(
  cmd: string,
  args: string[],
  opts: { timeout?: number; maxBuffer?: number; cwd?: string } = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, opts, (err, stdout, stderr) => {
      const out =
        typeof stdout === 'string' ? stdout : (stdout as unknown as Buffer | undefined)?.toString() ?? '';
      const errStr =
        typeof stderr === 'string' ? stderr : (stderr as unknown as Buffer | undefined)?.toString() ?? '';
      if (err) {
        const e = err as Error & { stdout?: string; stderr?: string; code?: number };
        e.stdout = out;
        e.stderr = errStr || e.stderr || '';
        reject(e);
        return;
      }
      resolve({ stdout: out, stderr: errStr });
    });
  });
}

// orchestrator/bin/status (what `rl status` runs on the VM) emits `claimed` +
// `agent_id` per slot. `claimed_by` is a legacy alias kept for older mocks.
interface RlStatusSlot {
  slot: number;
  claimed?: boolean | null;
  agent_id?: string | null;
  claimed_by?: string | null;
  branch?: string | null;
}
const slotOwner = (s: RlStatusSlot): string | null => s.agent_id ?? s.claimed_by ?? null;
const slotIsClaimed = (s: RlStatusSlot): boolean => s.claimed === true || !!slotOwner(s);
/** The VM command `rl status` maps to (rl-infra/cli/rl → orchestrator/bin/<cmd>). */
export const RL_STATUS_CMD = '/srv/rl-infra/orchestrator/bin/status';
interface RlStatusResponse {
  slots?: RlStatusSlot[];
}

/**
 * Resolve the slot the calling agent holds via the VM's orchestrator/bin/status
 * (a pure read; JSON by default). There is no orchestrator/bin/rl on the VM —
 * the old `bin/rl status --json` call failed every time and returned null.
 * Prefer the slot whose agent_id (legacy: claimed_by) matches agentId; else fall back to the first
 * claimed slot (covers test mocks + future claimed_by shape changes).
 * `exact: true` (ROK-1793 S2 parallel gate) disables that fallback: the caller
 * must own the slot, or an unclaimed agent would copy someone else's workspace.
 */
export async function resolveSlot(
  sshUser: string,
  sshHost: string,
  agentId: string,
  opts: { exact?: boolean } = {},
): Promise<number | null> {
  try {
    const { stdout } = await execFileP(
      'ssh',
      [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=5',
        `${sshUser}@${sshHost}`,
        RL_STATUS_CMD,
      ],
      { timeout: 15_000, maxBuffer: 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout.trim()) as RlStatusResponse;
    const slots = parsed.slots ?? [];
    const match = slots.find((s) => slotOwner(s) === agentId);
    if (match) return match.slot;
    if (opts.exact) return null;
    const claimed = slots.find(slotIsClaimed);
    return claimed ? claimed.slot : null;
  } catch {
    return null;
  }
}

/**
 * Bug R defensive re-scaffold. Probes the runner's /workspace/.git/objects; if
 * missing, rebuilds it from the laptop-side origin + branch (falling back to
 * main). Returns null when nothing needed doing or the branch was fetched, a
 * warning when only main could be fetched, and THROWS when the scaffold failed
 * (both fetches failed, or HEAD is unborn afterwards) — an unborn HEAD makes
 * validate-ci.sh count every path as changed (TDB 2026-12-11, batch M).
 */
export async function ensureRunnerGit(
  sshUser: string,
  sshHost: string,
  agentId: string,
  worktreePath: string | undefined,
): Promise<string | null> {
  // ROK-2205 r3 m1: exact — a re-scaffold (rm -rf .git) must only ever touch
  // the caller's own runner, never the fallback's first claimed slot.
  const slot = await resolveSlot(sshUser, sshHost, agentId, { exact: true });
  if (slot === null) return null;

  const container = `rl-runner-${slot}`;
  try {
    await execFileP(
      'ssh',
      [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=5',
        `${sshUser}@${sshHost}`,
        // A .git whose HEAD is unborn (a failed scaffold) is not a scaffold.
        `docker exec ${container} git -C /workspace rev-parse --verify -q HEAD`,
      ],
      { timeout: 10_000 },
    );
    return null;
  } catch {
    // missing — fall through to scaffold
  }

  const cwd = worktreePath ?? process.cwd();
  let originUrl: string;
  let branch: string;
  try {
    originUrl = execFileSync('git', ['-C', cwd, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
    }).trim();
  } catch {
    return null;
  }
  if (!originUrl) return null;
  try {
    branch = execFileSync('git', ['-C', cwd, 'branch', '--show-current'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
    }).trim();
  } catch {
    branch = '';
  }
  if (!branch) branch = 'main';

  return scaffoldRunnerGit(sshUser, sshHost, container, originUrl, branch);
}

export const SCAFFOLD_FELL_BACK = 'RL_SCAFFOLD_REF=main';

/** Exported for tests: the shell script the runner runs to rebuild .git. */
export function scaffoldScript(originUrl: string, branch: string): string {
  const b = shellQuote(branch);
  return (
    // The EXIT trap removes a half-built .git on any failure (41, 42, set -e),
    // so the next probe re-scaffolds instead of trusting an unborn HEAD.
    `set -e; cd /workspace; rm -rf .git; trap '[ $? -eq 0 ] || rm -rf .git' EXIT; git init -q; ` +
    `git remote add origin ${shellQuote(originUrl)}; ` +
    `if git fetch origin ${b} --depth=500 -q; then echo RL_SCAFFOLD_REF=branch; ` +
    `elif git fetch origin main --depth=500 -q; then echo ${SCAFFOLD_FELL_BACK}; ` +
    `else echo "RL_SCAFFOLD_FAIL: git fetch of ${branch.replace(/[^\w./-]/g, '')} and main both failed" >&2; exit 41; fi; ` +
    `git reset -q --mixed FETCH_HEAD; ` +
    `git checkout -q -B ${b} 2>/dev/null || true; ` +
    `git rev-parse --verify -q HEAD >/dev/null || ` +
    `{ echo "RL_SCAFFOLD_FAIL: HEAD is unborn after the scaffold" >&2; exit 42; }`
  );
}

async function scaffoldRunnerGit(
  sshUser: string,
  sshHost: string,
  container: string,
  originUrl: string,
  branch: string,
): Promise<string | null> {
  const script = scaffoldScript(originUrl, branch);
  const sshArgs = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', `${sshUser}@${sshHost}`];
  let stdout: string;
  try {
    ({ stdout } = await execFileP(
      'ssh',
      [...sshArgs, `docker exec -i ${container} bash -c ${shellQuote(script)}`],
      { timeout: 60_000 },
    ));
  } catch (err) {
    throw new Error(`runner .git re-scaffold on ${container} failed: ${scaffoldFailReason(err)}`);
  }
  if (stdout.includes(SCAFFOLD_FELL_BACK)) {
    return `runner .git on ${container} was rebuilt from origin/main: origin/${branch} could not be fetched (unpushed branch?), so diff-scoped tiers compare against main.`;
  }
  return null;
}

/**
 * Why the scaffold failed, without the error message: execFile's message holds
 * the whole ssh command line, origin URL included, and an https origin can
 * carry a token. Only the script's own RL_SCAFFOLD_FAIL line is passed on.
 */
export function scaffoldFailReason(err: unknown): string {
  if (typeof err !== 'object' || err === null) return 'unknown error';
  const stderr = 'stderr' in err && typeof err.stderr === 'string' ? err.stderr : '';
  const last = stderr.trim().split('\n').pop() ?? '';
  if (last.startsWith('RL_SCAFFOLD_FAIL')) return last;
  const code = 'code' in err ? String(err.code) : '?';
  return `exit ${code}${'killed' in err && err.killed === true ? ' (timeout)' : ''}`;
}
