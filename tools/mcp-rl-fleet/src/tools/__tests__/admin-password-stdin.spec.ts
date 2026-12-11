// ROK-2339 — the env admin password never rides an argv.
//
// Two VM-side argv leaks are pinned here with a REAL shell, not string matching:
//   1. rl_validate_ci's ssh remote command (the VM login shell runs it as
//      `bash -c '<remote>'`, so anything in it shows in `ps`). The password now
//      travels on the ssh session's stdin and the remote reads it with a builtin.
//   2. The env re-seed's `docker exec -e ADMIN_PASSWORD="$PW"` put the value on
//      the docker CLI argv. It now exports PW and passes `-e ADMIN_PASSWORD`.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveSecretStdin } from '../validate-ci-target.js';
import { execFileP } from '../runner-git.js';
import { buildSeedRemote } from '../env-admin-seed.js';

const FAKE_PW = 'test-pw-not-real';

/** The remote rl_validate_ci builds, minus task-start: a child echoes what it inherited. */
function remoteWith(prefix: string): string {
  return `${prefix}RL_AGENT_ID='agent-1' bash -c 'printf "%s" "$ADMIN_PASSWORD"'`;
}

describe('rl_validate_ci dispatch — password over ssh stdin', () => {
  it('keeps the password off the remote command line', () => {
    const secret = resolveSecretStdin(FAKE_PW);
    const remote = remoteWith(secret?.prefix ?? '');
    expect(
      remote.includes(FAKE_PW),
      `the ssh remote command is the VM-side bash argv — expected no password in it, got: ${remote}`,
    ).toBe(false);
    expect(secret?.input, 'the stdin payload must carry the password as one line').toBe(`${FAKE_PW}\n`);
  });

  it('a real shell reads it from stdin and the wrapped child inherits it', async () => {
    const secret = resolveSecretStdin(FAKE_PW);
    const argv = ['-c', remoteWith(secret?.prefix ?? '')];
    const opts = secret?.input !== undefined ? { input: secret.input } : {};
    const { stdout } = await execFileP('bash', argv, opts);
    expect(stdout, 'the child must see ADMIN_PASSWORD exactly as before').toBe(FAKE_PW);
    expect(JSON.stringify(argv).includes(FAKE_PW), 'bash argv must not contain the password').toBe(false);
  });

  it('without a password the remote is unchanged and nothing is written to stdin', () => {
    expect(resolveSecretStdin(null)).toEqual({ prefix: '', input: undefined });
  });

  it('refuses a multi-line password rather than truncating it', () => {
    expect(resolveSecretStdin('a\nb')).toBeNull();
    expect(resolveSecretStdin('a\rb')).toBeNull();
    expect(resolveSecretStdin('a\u0000b')).toBeNull();
  });
});

describe('env admin re-seed — password off the docker argv', () => {
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'rok-2339-'));
    // Fake docker: record its argv and the ADMIN_PASSWORD it inherited.
    const fake = join(dir, 'docker');
    writeFileSync(
      fake,
      '#!/usr/bin/env bash\nprintf "%s\\n" "$@" > "$RL_T_ARGV"\nprintf "%s" "${ADMIN_PASSWORD:-}" > "$RL_T_ENV"\n',
    );
    chmodSync(fake, 0o755);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('the docker CLI gets -e ADMIN_PASSWORD with no value, and the value via its env', async () => {
    const argvFile = join(dir, 'argv');
    const envFile = join(dir, 'env');
    const { stdout } = await execFileP('bash', ['-c', buildSeedRemote('rok-1')], {
      input: '',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, RL_T_ARGV: argvFile, RL_T_ENV: envFile },
    });
    const seeded = stdout.match(/RL_SEEDED_PW=(.+)$/m)?.[1] ?? '';
    expect(seeded, 'the remote must still report the seeded password').toMatch(/^rl-ci-[0-9a-f]{16}$/);
    const dockerArgv = readFileSync(argvFile, 'utf8');
    expect(
      dockerArgv.includes(seeded),
      `the docker exec argv is visible in ps — expected no password in it, got:\n${dockerArgv}`,
    ).toBe(false);
    expect(dockerArgv.split('\n')).toContain('ADMIN_PASSWORD');
    expect(readFileSync(envFile, 'utf8'), 'docker must inherit ADMIN_PASSWORD from its env').toBe(seeded);
  });
});
