// ROK-1331 M2 — rl_validate_ci async-by-default + wait:true chaining + Bug C.
// Stubs the child_process boundary so neither SSH nor rl CLI run.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { z } from 'zod';

const mockExecFile = vi.fn();
vi.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => mockExecFile(...args),
  execFileSync: (...args: unknown[]) => mockExecFile(...args),
  default: {
    execFile: (...args: unknown[]) => mockExecFile(...args),
    execFileSync: (...args: unknown[]) => mockExecFile(...args),
  },
}));

import * as validateCi from '../validate-ci.js';
import { deriveAgentId } from '../../exec.js';
import * as envDeploy from '../env-deploy.js';
import * as release from '../release.js';

function execFileOk(stdout: string | object): void {
  const payload = typeof stdout === 'string' ? stdout : JSON.stringify(stdout);
  mockExecFile.mockImplementationOnce(
    (
      _cmd: string,
      _args: string[],
      _opts: unknown,
      cb: (err: Error | null, stdout: string, stderr: string) => void,
    ) => {
      const callback = typeof _opts === 'function' ? (_opts as typeof cb) : cb;
      callback(null, payload, '');
    },
  );
}

/** Capture every execFile call's argv for assertions. */
// ROK-2339: what each execFile child received on stdin, keyed by its argv.
const stdinWrites: { args: string[]; data: string }[] = [];

function execFileAlwaysOk(stdoutResolver: (cmd: string, args: string[]) => unknown): void {
  stdinWrites.length = 0;
  mockExecFile.mockImplementation(
    (
      cmd: string,
      args: string[],
      _opts: unknown,
      cb: (err: Error | null, stdout: string, stderr: string) => void,
    ) => {
      const callback = typeof _opts === 'function' ? (_opts as typeof cb) : cb;
      const payload = stdoutResolver(cmd, args);
      const out = typeof payload === 'string' ? payload : JSON.stringify(payload);
      callback(null, out, '');
      return { stdin: { on: () => undefined, end: (data: string) => stdinWrites.push({ args, data }) } };
    },
  );
}

beforeEach(() => {
  mockExecFile.mockReset();
});

describe('AC1 — rl_validate_ci async-by-default returns task_id within 1s', () => {
  it('with wait:false returns {ok:true, task_id, log_url, started_at} quickly', async () => {
    // Slot resolution (orchestrator/bin/status) returns slot 1.
    execFileAlwaysOk((_cmd: string, args: string[]) => {
      const argv = args.join(' ');
      if (argv.includes('rev-parse')) return ''; // git probes
      if (argv.includes('show-current')) return '';
      if (argv.includes('orchestrator/bin/status')) {
        return { slots: [{ slot: 1, claimed_by: 'this-agent', branch: 'rok-1331' }] };
      }
      // task-start returns {ok, task_id, log_path, started_at}
      return {
        ok: true,
        task_id: 'abcd1234',
        log_path: '/srv/rl-infra/state/tasks/abcd1234.log',
        started_at: '2026-05-20T12:00:00.000Z',
      };
    });
    const result = (await validateCi.execute({
      args: ['--no-e2e'],
      wait: false,
    })) as validateCi.ValidateCiAsyncResult;
    expect(result.ok).toBe(true);
    expect(result.task_id).toMatch(/^[a-z0-9]{8,32}$/);
    expect(result.log_url).toContain(result.task_id ?? '');
    expect(result.started_at).toBeTruthy();
    // "Returns quickly" means it never waits on the task: no task-status
    // poll (executeWait → executeStatus) is issued on the wait:false path.
    // Asserted structurally — a wall-clock bound flaked at ~1.5s on shared CI.
    const argvs = mockExecFile.mock.calls.map((c) =>
      (Array.isArray(c[1]) ? (c[1] as string[]) : []).join(' '),
    );
    expect(argvs.some((a) => a.includes('task-start'))).toBe(true);
    expect(argvs.filter((a) => a.includes('task-status'))).toEqual([]);
  });
});

describe('ROK-2205 r3 m2 — an unclaimed caller never borrows another agent\'s slot', () => {
  it('dispatches without --slot (task-start owns no_slot) when only another agent holds a claim', async () => {
    execFileAlwaysOk((_cmd: string, args: string[]) => {
      const argv = args.join(' ');
      if (argv.includes('rev-parse')) return '';
      if (argv.includes('show-current')) return '';
      if (argv.includes('orchestrator/bin/status')) {
        return { slots: [{ slot: 1, claimed: true, agent_id: 'someone-else' }] };
      }
      return { ok: true, task_id: 'm2m2m2m2', started_at: '2026-11-18T02:00:00.000Z' };
    });
    const result = (await validateCi.execute({ args: ['--scoped'], wait: false })) as validateCi.ValidateCiAsyncResult;
    const startCall = mockExecFile.mock.calls
      .map((c) => (Array.isArray(c[1]) ? (c[1] as string[]).join(' ') : ''))
      .find((a) => a.includes('task-start'));
    expect(startCall).toBeDefined();
    expect(startCall).not.toMatch(/--slot \d/);
    expect((result as { slot?: number }).slot).toBeUndefined();
  });
});

describe('AC9 — wait:true chains internally to executeWait (sync shape preserved)', () => {
  it('returns full validate-ci output when wait:true (mocked task-status reports terminal)', async () => {
    execFileAlwaysOk((_cmd: string, args: string[]) => {
      const argv = args.join(' ');
      if (argv.includes('orchestrator/bin/status')) {
        return { slots: [{ slot: 1, claimed_by: 'this-agent' }] };
      }
      if (argv.includes('task-start')) {
        return {
          ok: true,
          task_id: 'waitable1',
          log_path: '/srv/rl-infra/state/tasks/waitable1.log',
          started_at: '2026-05-20T12:00:00.000Z',
        };
      }
      // task-status (called via executeWait → executeStatus)
      return {
        ok: true,
        task_id: 'waitable1',
        tool: 'rl_validate_ci',
        slot: 1,
        args_summary: '--no-e2e',
        started_at: '2026-05-20T12:00:00.000Z',
        finished_at: '2026-05-20T12:05:00.000Z',
        elapsed_seconds: 300,
        mcp_runtime_status: 'succeeded',
        script_exit_code: 0,
        steps: [{ name: 'Build (all workspaces)', status: 'PASS', duration_s: 45 }],
        log_tail: '',
        log_url: 'https://fleet.gamernight.net/api/tasks/waitable1/log',
        log_path: '/srv/rl-infra/state/tasks/waitable1.log',
      };
    });
    const result = await validateCi.execute({ args: ['--no-e2e'], wait: true });
    // wait:true should return the resolved status (mcp_runtime_status terminal).
    expect((result as { mcp_runtime_status?: string }).mcp_runtime_status).toBe('succeeded');
  });
});

describe('default wait_timeout_seconds is 120 (ROK-1362 hard cap)', () => {
  // ROK-1362 — the shared waitFragment now caps at 120s and defaults to 120.
  it('schema defaults wait_timeout_seconds to 120 and rejects >120', () => {
    const schema = z.object({
      wait: z.boolean().optional(),
      wait_timeout_seconds: z.number().int().min(5).max(120).default(120),
    });
    expect(schema.parse({ wait: true }).wait_timeout_seconds).toBe(120);
    expect(() => schema.parse({ wait: true, wait_timeout_seconds: 1800 })).toThrow();
  });
});

describe('Bug C — validate-ci.ts invokes target via `bash <script>` (not bare path)', () => {
  it('SSH remote command starts the script with `bash /workspace/scripts/validate-ci.sh`', async () => {
    execFileAlwaysOk((_cmd: string, args: string[]) => {
      const argv = args.join(' ');
      if (argv.includes('orchestrator/bin/status')) {
        return { slots: [{ slot: 1, claimed_by: 'this-agent' }] };
      }
      return { ok: true, task_id: 'bugc0001', started_at: '2026-05-20T12:00:00.000Z' };
    });
    await validateCi.execute({ args: [], wait: false });
    // Find the task-start SSH call's argv and assert `bash /workspace/scripts/validate-ci.sh`.
    const sshCall = mockExecFile.mock.calls.find((call: unknown[]) => {
      const a = call[1] as string[];
      return Array.isArray(a) && a.some((s) => typeof s === 'string' && s.includes('task-start'));
    });
    expect(sshCall, 'expected an SSH argv containing task-start').toBeTruthy();
    const argvStr = JSON.stringify(sshCall![1]);
    expect(argvStr).toContain('bash');
    expect(argvStr).toContain('/workspace/scripts/validate-ci.sh');
    // Confirm it is NOT invoking the script directly without bash.
    expect(argvStr).not.toMatch(/-- \/workspace\/scripts\/validate-ci\.sh/);
  });
});

describe('Bug D (Session 4 dogfood) — targetCmd routes through run-on-runner', () => {
  // task-start runs the wrapped cmd on the HOST. validate-ci.sh lives inside
  // the runner container at /workspace, so the targetCmd MUST first `docker
  // exec` into the container via run-on-runner. Without this wrap the M2
  // async path returns script_exit_code:127 immediately.
  it('SSH argv contains `run-on-runner` before the inner bash invocation', async () => {
    execFileAlwaysOk((_cmd: string, args: string[]) => {
      const argv = args.join(' ');
      if (argv.includes('orchestrator/bin/status')) {
        return { slots: [{ slot: 1, claimed_by: 'this-agent' }] };
      }
      return { ok: true, task_id: 'bugd0001', started_at: '2026-05-20T12:00:00.000Z' };
    });
    await validateCi.execute({ args: ['--no-e2e'], wait: false });
    const sshCall = mockExecFile.mock.calls.find((call: unknown[]) => {
      const a = call[1] as string[];
      return Array.isArray(a) && a.some((s) => typeof s === 'string' && s.includes('task-start'));
    });
    const argvStr = JSON.stringify(sshCall![1]);
    expect(argvStr).toContain('/srv/rl-infra/orchestrator/bin/run-on-runner-with-heartbeat');
    // run-on-runner must precede the `bash /workspace/...` so that the
    // bash subshell executes INSIDE the container.
    const runIdx = argvStr.indexOf('run-on-runner-with-heartbeat');
    const bashIdx = argvStr.indexOf('/workspace/scripts/validate-ci.sh');
    expect(runIdx).toBeGreaterThan(-1);
    expect(bashIdx).toBeGreaterThan(runIdx);
  });

  it('against_env_slug env vars are wrapped inside the bash -c subshell', async () => {
    execFileAlwaysOk((_cmd: string, args: string[]) => {
      const argv = args.join(' ');
      if (argv.includes('orchestrator/bin/status')) {
        return { slots: [{ slot: 1, claimed_by: 'this-agent' }] };
      }
      return { ok: true, task_id: 'bugd0002', started_at: '2026-05-20T12:00:00.000Z' };
    });
    await validateCi.execute({
      args: ['--only-e2e'],
      against_env_slug: 'demo',
      wait: false,
    });
    const sshCall = mockExecFile.mock.calls.find((call: unknown[]) => {
      const a = call[1] as string[];
      return Array.isArray(a) && a.some((s) => typeof s === 'string' && s.includes('task-start'));
    });
    const argvStr = JSON.stringify(sshCall![1]);
    // The env-vars block must live INSIDE the bash -c quoted payload, not
    // outside (where it would only apply to the HOST run-on-runner process
    // and never cross the docker exec boundary).
    expect(argvStr).toContain('bash -c');
    expect(argvStr).toContain('BASE_URL');
    const bashCIdx = argvStr.indexOf('bash -c');
    const baseUrlIdx = argvStr.indexOf('BASE_URL');
    expect(baseUrlIdx).toBeGreaterThan(bashCIdx);
  });
});

describe('ROK-1368 — against_env_slug threads the re-seeded ADMIN_PASSWORD', () => {
  it('sends the re-seeded ADMIN_PASSWORD on ssh stdin, never on the argv (ROK-1846 c6, ROK-2339)', async () => {
    execFileAlwaysOk((_cmd: string, args: string[]) => {
      const argv = args.join(' ');
      if (argv.includes('orchestrator/bin/status')) {
        return { slots: [{ slot: 1, claimed_by: 'this-agent' }] };
      }
      // The re-seed SSH call echoes the password it set.
      if (argv.includes('bootstrap-admin') || argv.includes('RL_SEEDED_PW')) {
        return 'RL_SEEDED_PW=rl-ci-deadbeef';
      }
      return { ok: true, task_id: 'pw000001', started_at: '2026-05-20T12:00:00.000Z' };
    });
    await validateCi.execute({
      args: ['--only-e2e'],
      against_env_slug: 'demo',
      wait: false,
    });
    const sshCall = mockExecFile.mock.calls.find((call: unknown[]) => {
      const a = call[1] as string[];
      return Array.isArray(a) && a.some((s) => typeof s === 'string' && s.includes('task-start'));
    });
    const argvStr = JSON.stringify(sshCall?.[1]);
    // The ssh remote command is the VM login shell's `bash -c` argv (ps,
    // audit): the value must not be on it in any form.
    expect(argvStr, `ssh argv must not carry the password, got ${argvStr}`).not.toContain('rl-ci-deadbeef');
    expect(argvStr).not.toMatch(/(PASSWORD|TOKEN|SECRET)=/);
    // The remote reads it with a builtin BEFORE task-start, which inherits it.
    const remote = (sshCall?.[1] as string[] | undefined)?.find((s) => s.includes('task-start')) ?? '';
    expect(remote.indexOf('read -r ADMIN_PASSWORD')).toBeGreaterThanOrEqual(0);
    expect(remote.indexOf('export ADMIN_PASSWORD')).toBeGreaterThanOrEqual(0);
    expect(remote.indexOf('export ADMIN_PASSWORD')).toBeLessThan(remote.indexOf('task-start'));
    const sent = stdinWrites.find((w) => w.args.some((s) => s.includes('task-start')));
    expect(sent?.data, 'the task-start ssh call must write the password to stdin').toBe('rl-ci-deadbeef\n');
  });

  it('omits ADMIN_PASSWORD on the laptop-local path (no against_env_slug)', async () => {
    execFileAlwaysOk((_cmd: string, args: string[]) => {
      const argv = args.join(' ');
      if (argv.includes('orchestrator/bin/status')) {
        return { slots: [{ slot: 1, claimed_by: 'this-agent' }] };
      }
      return { ok: true, task_id: 'pw000002', started_at: '2026-05-20T12:00:00.000Z' };
    });
    await validateCi.execute({ args: ['--only-e2e'], wait: false });
    const sshCall = mockExecFile.mock.calls.find((call: unknown[]) => {
      const a = call[1] as string[];
      return Array.isArray(a) && a.some((s) => typeof s === 'string' && s.includes('task-start'));
    });
    expect(JSON.stringify(sshCall![1])).not.toContain('ADMIN_PASSWORD');
    expect(stdinWrites, 'no password → nothing written to ssh stdin').toHaveLength(0);
  });
});

describe('rl_env_deploy is now ASYNC by default (ROK-1362)', () => {
  it('TOOL_DESCRIPTION documents the async task_id + polling pattern', () => {
    // ROK-1362 inverted the old "this tool is SYNC" contract: env_deploy now
    // returns a local-... task_id and the description must teach polling.
    expect(envDeploy.TOOL_DESCRIPTION).toMatch(/ASYNC BY DEFAULT/);
    expect(envDeploy.TOOL_DESCRIPTION).toMatch(/task_id:'local-\.\.\.'|local-\.\.\./);
    expect(envDeploy.TOOL_DESCRIPTION).toMatch(/rl_task_status|rl_task_wait/);
    // The old SYNC boast is gone.
    expect(envDeploy.TOOL_DESCRIPTION).not.toMatch(/this tool is SYNC/);
  });

  it('accepts wait / wait_timeout_seconds (≤120) at the schema boundary', () => {
    // Mirrors index.ts envDeploySchema's waitFragment.
    const schema = z
      .object({
        slug: z.string().regex(/^[a-z0-9-]+$/),
        wait: z.boolean().optional(),
        wait_timeout_seconds: z.number().int().min(5).max(120).default(120),
      })
      .strict();
    expect(schema.parse({ slug: 'foo', wait: false }).wait_timeout_seconds).toBe(120);
    expect(() => schema.parse({ slug: 'foo', wait_timeout_seconds: 1800 })).toThrow();
  });
});

describe('rl_release returns cancelled_tasks: string[]', () => {
  it('parses cancelled_tasks from orchestrator release output', async () => {
    execFileOk({
      ok: true,
      slot: 1,
      destroyed_envs: [],
      cancelled_tasks: ['abc123def', 'task222zz'],
    });
    const result = await release.execute({});
    expect(result.ok).toBe(true);
    expect(Array.isArray(result.cancelled_tasks)).toBe(true);
    expect(result.cancelled_tasks).toEqual(['abc123def', 'task222zz']);
  });

  it('returns cancelled_tasks: [] (empty, not omitted) when no in-flight tasks', async () => {
    execFileOk({ ok: true, slot: 1, destroyed_envs: [], cancelled_tasks: [] });
    const result = await release.execute({});
    expect(result.cancelled_tasks).toEqual([]);
  });
});

describe('TDB:1452 — the dispatched watchdog budget defaults by run shape', () => {
  function dispatchedTimeoutFlag(): string | undefined {
    const sshCall = mockExecFile.mock.calls.find((call: unknown[]) => {
      const a = call[1] as string[];
      return Array.isArray(a) && a.some((s) => typeof s === 'string' && s.includes('task-start'));
    });
    const argvStr = JSON.stringify(sshCall?.[1] ?? []);
    return argvStr.match(/--timeout-seconds \d+/)?.[0];
  }

  // ROK-1793 S2 Codex r4: the parallel path needs the CALLER's own claim, so
  // slot 1 is claimed by the id the tool derives for this process.
  let claimant = deriveAgentId();
  beforeEach(() => {
    claimant = deriveAgentId();
    execFileAlwaysOk((_cmd: string, args: string[]) => {
      if (args.join(' ').includes('orchestrator/bin/status')) {
        return { slots: [{ slot: 1, claimed_by: claimant }] };
      }
      return { ok: true, task_id: 'tdb14520', started_at: '2026-10-01T12:00:00.000Z' };
    });
  });

  it('refuses a parallel gate when only ANOTHER agent holds a claim (no fallback slot)', async () => {
    claimant = 'someone-else';
    const r = await validateCi.execute({
      fleet: true,
      parallel: true,
      base_url: 'https://slot-1.gamernight.net',
      admin_password: 'x',
      wait: false,
    });
    expect(r).toMatchObject({ ok: false, error: 'parallel_requires_claim' });
    expect(dispatchedTimeoutFlag()).toBeUndefined();
  });

  it('passes --timeout-seconds 5400 to task-start for an --only-e2e run', async () => {
    await validateCi.execute({ args: ['--only-e2e'], wait: false });
    expect(dispatchedTimeoutFlag()).toBe('--timeout-seconds 5400');
  });

  it('keeps --timeout-seconds 1800 for a --static run', async () => {
    await validateCi.execute({ args: ['--static'], wait: false });
    expect(dispatchedTimeoutFlag()).toBe('--timeout-seconds 1800');
  });

  // The headline TDB:1452 path: the BOOLEAN fleet param only becomes --fleet
  // inside resolveArgs, so this goes red if the helper is fed params.args.
  it('passes --timeout-seconds 5400 for a fleet:true dispatch (no raw args)', async () => {
    await validateCi.execute({
      fleet: true,
      base_url: 'https://slot-1.gamernight.net',
      admin_password: 'tdb1452-test-pw',
      wait: false,
    });
    expect(dispatchedTimeoutFlag(), 'fleet:true must reach task-start as a long gate').toBe(
      '--timeout-seconds 5400',
    );
  });

  // ROK-1793 S2 review P2: P outlives its children (admission waits, the copy,
  // phase-2 child C), so it gets child + C allowance + margin, and the child
  // budget goes to gate-fanout explicitly.
  it('gives a parallel parent phase 1 + C (child + 2700s lock wait) + 600s and passes --child-timeout', async () => {
    await validateCi.execute({
      fleet: true,
      parallel: true,
      base_url: 'https://slot-1.gamernight.net',
      admin_password: 'x',
      wait: false,
    });
    expect(dispatchedTimeoutFlag()).toBe('--timeout-seconds 14100');
    const sshCall = mockExecFile.mock.calls.find((call: unknown[]) =>
      JSON.stringify(call[1] ?? []).includes('gate-fanout'),
    );
    expect(JSON.stringify(sshCall?.[1] ?? [])).toContain('--child-timeout 5400');
  });

  it('passes --timeout-seconds 5400 for a bare run (the script default is the full pipeline)', async () => {
    await validateCi.execute({ wait: false });
    expect(dispatchedTimeoutFlag()).toBe('--timeout-seconds 5400');
  });

  it('keeps --timeout-seconds 1800 when only_unit narrows the run', async () => {
    await validateCi.execute({ only_unit: true, wait: false });
    expect(dispatchedTimeoutFlag()).toBe('--timeout-seconds 1800');
  });

  it('honours an explicit timeout_seconds over the e2e default', async () => {
    await validateCi.execute({ args: ['--with-e2e'], timeout_seconds: 900, wait: false });
    expect(dispatchedTimeoutFlag()).toBe('--timeout-seconds 900');
  });
});
