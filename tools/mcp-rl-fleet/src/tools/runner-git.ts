// ROK-1362 — runner slot resolution + git re-scaffold, extracted from
// validate-ci.ts so that file stays under the 300-line cap and these helpers
// are independently testable + reusable (rl_run_on_runner's >120s task-route
// reuses resolveSlot for the --slot watchdog flag).

import { execFile, execFileSync } from 'node:child_process';
import { shellQuote } from '../exec.js';

export function execFileP(
  cmd: string,
  args: string[],
  opts: { timeout?: number; maxBuffer?: number; cwd?: string; env?: NodeJS.ProcessEnv; input?: string } = {},
): Promise<{ stdout: string; stderr: string }> {
  const { input, ...execOpts } = opts;
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, execOpts, (err, stdout, stderr) => {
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
    // ROK-2339: `input` goes to the child's stdin (a secret that must stay off
    // argv). An EPIPE when the child exits early is reported by the callback.
    const stdin = child?.stdin;
    if (input !== undefined && stdin) {
      stdin.on('error', () => undefined);
      stdin.end(input);
    }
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
 * main). Non-fatal — every failure path is swallowed.
 */
export async function ensureRunnerGit(
  sshUser: string,
  sshHost: string,
  agentId: string,
  worktreePath: string | undefined,
): Promise<void> {
  // ROK-2205 r3 m1: exact — a re-scaffold (rm -rf .git) must only ever touch
  // the caller's own runner, never the fallback's first claimed slot.
  const slot = await resolveSlot(sshUser, sshHost, agentId, { exact: true });
  if (slot === null) return;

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
        `docker exec ${container} test -d /workspace/.git/objects`,
      ],
      { timeout: 10_000 },
    );
    return;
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
    return;
  }
  if (!originUrl) return;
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

  const script =
    `set -e; cd /workspace; rm -rf .git; git init -q; ` +
    `git remote add origin ${shellQuote(originUrl)}; ` +
    `git fetch origin ${shellQuote(branch)} --depth=500 -q || ` +
    `git fetch origin main --depth=500 -q; ` +
    `git reset --mixed FETCH_HEAD; ` +
    `git checkout -q -B ${shellQuote(branch)} 2>/dev/null || true`;
  await execFileP(
    'ssh',
    [
      '-o',
      'BatchMode=yes',
      '-o',
      'ConnectTimeout=10',
      `${sshUser}@${sshHost}`,
      `docker exec -i ${container} bash -c ${shellQuote(script)}`,
    ],
    { timeout: 60_000 },
  ).catch(() => {
    /* non-fatal */
  });
}
