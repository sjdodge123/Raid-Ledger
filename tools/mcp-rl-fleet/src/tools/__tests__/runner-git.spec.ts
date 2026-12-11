// ROK-1362 — resolveSlot extracted from validate-ci into runner-git. Mocks the
// child_process boundary (no real SSH).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockExecFile = vi.fn();
vi.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => mockExecFile(...args),
  execFileSync: (...args: unknown[]) => mockExecFile(...args),
  default: {
    execFile: (...args: unknown[]) => mockExecFile(...args),
    execFileSync: (...args: unknown[]) => mockExecFile(...args),
  },
}));

import { resolveSlot, ensureRunnerGit, scaffoldScript, RL_STATUS_CMD } from '../runner-git.js';

function execFileOk(stdout: string): void {
  mockExecFile.mockImplementationOnce(
    (
      _cmd: string,
      _args: string[],
      _opts: unknown,
      cb: (e: Error | null, o: string, s: string) => void,
    ) => {
      const callback = typeof _opts === 'function' ? (_opts as typeof cb) : cb;
      callback(null, stdout, '');
    },
  );
}
function execFileFail(): void {
  mockExecFile.mockImplementationOnce(
    (
      _cmd: string,
      _args: string[],
      _opts: unknown,
      cb: (e: Error | null, o: string, s: string) => void,
    ) => {
      const callback = typeof _opts === 'function' ? (_opts as typeof cb) : cb;
      callback(Object.assign(new Error('ssh down'), { code: 255 }), '', 'ssh down');
    },
  );
}

beforeEach(() => mockExecFile.mockReset());

describe('resolveSlot', () => {
  // ROK-2205: the real `rl status --json` shape (claimed + agent_id, no claimed_by).
  // Matching only claimed_by returned null for every live claim, so the gate's
  // sync check could never verify and no sentinel could be written.
  it('matches the live status shape: agent_id + claimed', async () => {
    execFileOk(JSON.stringify({ slots: [
      { slot: 1, claimed: true, agent_id: 'other' },
      { slot: 2, claimed: true, agent_id: 'me' },
      { slot: 3, claimed: false, agent_id: null },
    ] }));
    expect(await resolveSlot('rl-agent', 'rl-infra', 'me', { exact: true })).toBe(2);
  });

  it('live shape: falls back to a claimed slot, never an unclaimed one', async () => {
    execFileOk(JSON.stringify({ slots: [
      { slot: 1, claimed: false, agent_id: null },
      { slot: 2, claimed: true, agent_id: 'someone' },
    ] }));
    expect(await resolveSlot('rl-agent', 'rl-infra', 'nomatch')).toBe(2);
  });

  it('live shape: null when every slot is free', async () => {
    execFileOk(JSON.stringify({ slots: [{ slot: 1, claimed: false, agent_id: null }] }));
    expect(await resolveSlot('rl-agent', 'rl-infra', 'me')).toBeNull();
  });

  it('prefers the slot whose claimed_by matches the agentId', async () => {
    execFileOk(JSON.stringify({ slots: [{ slot: 1, claimed_by: 'other' }, { slot: 4, claimed_by: 'me' }] }));
    expect(await resolveSlot('rl-agent', 'rl-infra', 'me')).toBe(4);
  });

  it('falls back to the first claimed slot when no exact match', async () => {
    execFileOk(JSON.stringify({ slots: [{ slot: 2, claimed_by: 'someone' }, { slot: 3, claimed_by: null }] }));
    expect(await resolveSlot('rl-agent', 'rl-infra', 'nomatch')).toBe(2);
  });

  it('exact mode (parallel gate): no fallback to another agent\'s claimed slot', async () => {
    execFileOk(JSON.stringify({ slots: [{ slot: 2, claimed_by: 'someone' }, { slot: 3, claimed_by: null }] }));
    expect(await resolveSlot('rl-agent', 'rl-infra', 'nomatch', { exact: true })).toBeNull();
  });

  it('exact mode still returns the caller\'s own slot', async () => {
    execFileOk(JSON.stringify({ slots: [{ slot: 1, claimed_by: 'other' }, { slot: 4, claimed_by: 'me' }] }));
    expect(await resolveSlot('rl-agent', 'rl-infra', 'me', { exact: true })).toBe(4);
  });

  it('returns null when nothing is claimed', async () => {
    execFileOk(JSON.stringify({ slots: [{ slot: 1, claimed_by: null }] }));
    expect(await resolveSlot('rl-agent', 'rl-infra', 'me')).toBeNull();
  });

  it('runs the VM status script that exists (orchestrator/bin/status, not bin/rl)', async () => {
    execFileOk(JSON.stringify({ slots: [{ slot: 1, claimed: true, agent_id: 'me' }] }));
    await resolveSlot('rl-agent', 'rl-infra', 'me');
    const args = mockExecFile.mock.calls[0]?.[1] as string[] | undefined;
    expect(args?.at(-1)).toBe('/srv/rl-infra/orchestrator/bin/status');
    expect(RL_STATUS_CMD).toBe('/srv/rl-infra/orchestrator/bin/status');
  });

  it('returns null on SSH failure (swallowed)', async () => {
    execFileFail();
    expect(await resolveSlot('rl-agent', 'rl-infra', 'me')).toBeNull();
  });
});

describe('ensureRunnerGit', () => {
  // ROK-2205 r3 m1: with resolveSlot live, the non-exact fallback handed an
  // unclaimed caller another agent's slot, and the re-scaffold ran there.
  it('never probes or re-scaffolds another agent\'s runner when the caller holds no claim', async () => {
    mockExecFile.mockImplementation(
      (_cmd: string, args: string[], _opts: unknown, cb?: (e: Error | null, o: string, s: string) => void) => {
        const callback = typeof _opts === 'function' ? (_opts as typeof cb) : cb;
        const argv = Array.isArray(args) ? args.join(' ') : '';
        const out = argv.includes(RL_STATUS_CMD)
          ? JSON.stringify({ slots: [{ slot: 2, claimed: true, agent_id: 'someone-else' }] })
          : '';
        if (callback) callback(null, out, '');
        return out; // execFileSync shares this mock
      },
    );
    await ensureRunnerGit('rl-agent', 'rl-infra', 'me', undefined);
    const argvs = mockExecFile.mock.calls.map((c) => (Array.isArray(c[1]) ? (c[1] as string[]).join(' ') : ''));
    expect(argvs.some((a) => a.includes('rl-runner-2')), JSON.stringify(argvs)).toBe(false);
    expect(argvs.length, JSON.stringify(argvs)).toBe(1);
  });
});

// TDB 2026-12-11 (batch M): the scaffold swallowed a failed fetch (`.catch(() => {})`),
// leaving the runner's HEAD unborn, so validate-ci.sh counted every path as changed.
describe('ensureRunnerGit scaffold failures are surfaced', () => {
  /** Runner owned by `me` on slot 3, .git missing, scaffold answered by `scaffold`. */
  function runnerWithoutGit(scaffold: {
    stdout?: string;
    stderr?: string;
    fail?: boolean;
    message?: string;
    objectsDirExists?: boolean;
  }): void {
    mockExecFile.mockImplementation(
      (_cmd: string, args: string[], _opts: unknown, cb?: (e: Error | null, o: string, s: string) => void) => {
        const callback = typeof _opts === 'function' ? (_opts as typeof cb) : cb;
        const argv = Array.isArray(args) ? args.join(' ') : '';
        if (argv.includes('remote get-url')) return 'git@github.com:o/r.git\n';
        if (argv.includes('--show-current')) return 'feat-x\n';
        if (argv.includes(RL_STATUS_CMD)) {
          callback?.(null, JSON.stringify({ slots: [{ slot: 3, claimed: true, agent_id: 'me' }] }), '');
        } else if (argv.includes('test -d /workspace/.git/objects')) {
          // a failed scaffold leaves .git/objects behind with HEAD unborn
          const ok = scaffold.objectsDirExists === true;
          callback?.(ok ? null : Object.assign(new Error('exit 1'), { code: 1 }), '', '');
        } else if (argv.includes('rev-parse --verify -q HEAD') && !argv.includes('git init')) {
          callback?.(Object.assign(new Error('exit 1'), { code: 1 }), '', '');
        } else if (scaffold.fail) {
          const msg = scaffold.message ?? 'Command failed';
          callback?.(Object.assign(new Error(msg), { code: 41 }), '', scaffold.stderr ?? '');
        } else {
          callback?.(null, scaffold.stdout ?? '', '');
        }
        return '';
      },
    );
  }

  it('throws, naming the cause, when the fetch of the branch and of main both fail', async () => {
    runnerWithoutGit({ fail: true, stderr: 'RL_SCAFFOLD_FAIL: git fetch of feat-x and main both failed\n' });
    await expect(ensureRunnerGit('rl-agent', 'rl-infra', 'me', '/wt')).rejects.toThrow(
      /rl-runner-3 failed: RL_SCAFFOLD_FAIL: git fetch of feat-x and main both failed/,
    );
  });

  it('warns that diffs compare against main when only main could be fetched', async () => {
    runnerWithoutGit({ stdout: 'RL_SCAFFOLD_REF=main\n' });
    expect(await ensureRunnerGit('rl-agent', 'rl-infra', 'me', '/wt')).toMatch(
      /rebuilt from origin\/main: origin\/feat-x could not be fetched/,
    );
  });

  it('returns no warning when the branch itself was fetched', async () => {
    runnerWithoutGit({ stdout: 'RL_SCAFFOLD_REF=branch\n' });
    expect(await ensureRunnerGit('rl-agent', 'rl-infra', 'me', '/wt')).toBeNull();
  });

  it('the scaffold script fails on a double fetch failure and on an unborn HEAD', () => {
    const script = scaffoldScript('git@github.com:o/r.git', 'feat-x');
    expect(script).toContain("elif git fetch origin main --depth=500 -q; then echo RL_SCAFFOLD_REF=main;");
    expect(script).toMatch(/both failed" >&2; exit 41; fi;/);
    expect(script).toMatch(/git rev-parse --verify -q HEAD >\/dev\/null \|\| \{ echo "RL_SCAFFOLD_FAIL: HEAD is unborn/);
  });

  // Review MAJOR-1 / Codex P2-1: .git/objects from a failed scaffold, HEAD unborn.
  it('re-scaffolds a runner whose .git exists but whose HEAD is unborn', async () => {
    runnerWithoutGit({ objectsDirExists: true, stdout: 'RL_SCAFFOLD_REF=branch\n' });
    await ensureRunnerGit('rl-agent', 'rl-infra', 'me', '/wt');
    const argvs = mockExecFile.mock.calls.map((c) => (Array.isArray(c[1]) ? (c[1] as string[]).join(' ') : ''));
    expect(argvs.some((a) => a.includes('git init')), `no re-scaffold ran: ${JSON.stringify(argvs)}`).toBe(true);
  });

  it('never echoes the ssh command line (origin URL, maybe a token) when the scaffold fails', async () => {
    const message = "Command failed: ssh rl-agent@rl-infra git remote add origin 'https://x-access-token:tok-not-real@github.com/o/r.git'";
    runnerWithoutGit({ fail: true, stderr: '', message });
    const err = await ensureRunnerGit('rl-agent', 'rl-infra', 'me', '/wt').then(() => null, (e: unknown) => e);
    expect(String(err)).toMatch(/rl-runner-3 failed: exit 41$/);
    expect(String(err)).not.toContain('tok-not-real');
  });

  it('a failed scaffold leaves no .git behind for the next probe to trust', async () => {
    const cp = await vi.importActual<typeof import('node:child_process')>('node:child_process');
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
    const os = await vi.importActual<typeof import('node:os')>('node:os');
    const dir = fs.mkdtempSync(`${os.tmpdir()}/rl-scaffold-`);
    try {
      const script = scaffoldScript(`${dir}/no-such-origin.git`, 'feat-x').replace('cd /workspace', `cd ${dir}`);
      const res = cp.spawnSync('bash', ['-c', script], { encoding: 'utf8' });
      expect(res.status, res.stderr).toBe(41);
      expect(fs.existsSync(`${dir}/.git`), 'half-built .git survived exit 41').toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
