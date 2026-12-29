// ROK-1368 re-seed helper, extracted from validate-ci.ts so rl_env_signin_link
// can obtain the env admin password the same way rl_validate_ci does — the
// value never leaves the MCP server process.
import { execFileP } from './runner-git.js';
import { VM_DOCKER_HOST } from '../docker-proxy.js';

// ROK-1368: re-assert admin@local in the spun env to a KNOWN password and
// return it, so Playwright's global-setup (scripts/playwright-global-setup.ts,
// `ADMIN_PASSWORD || 'password'`) authenticates against the fleet env. env-spin
// seeds the env admin from RL_ADMIN_PASSWORD (or a random rl-<hex>) and only
// RETURNS the plaintext — it never persists it keyed by slug, so the harness
// can't look it up later. We re-seed via the rl-docker-proxy (its unix socket, ROK-2049
// `docker exec` path rl_env_inspect already uses), preferring RL_ADMIN_PASSWORD
// so a tester's password stays stable, else a fresh rl-ci-<hex>. bootstrap-admin
// is idempotent (RESET_PASSWORD=true). Returns null on ANY failure — the caller
// then omits ADMIN_PASSWORD and global-setup keeps today's fallback behavior
// (fail-safe, never blocks the dispatch). slug is regex-gated [a-z0-9-]+ at the
// MCP boundary, so interpolation into the remote string is safe.
/** Remote shell for the re-seed. `requireFixed` swaps the random fallback for a hard fail. */
export function buildSeedRemote(slug: string, requireFixed = false): string {
  const container = `rl-env-${slug}-allinone`;
  const fallback = requireFixed
    ? `[ -z "$PW" ] && { printf 'RL_NO_FIXED_PW'; exit 3; }; `
    : `[ -z "$PW" ] && PW="rl-ci-$(openssl rand -hex 8)"; `;
  return (
    `PW="$(grep -E '^RL_ADMIN_PASSWORD=' /srv/rl-infra/.env 2>/dev/null | head -1 | cut -d= -f2-)"; ` +
    fallback +
    // ROK-2339: `export` is a builtin and `-e NAME` (no value) makes the docker
    // CLI copy it from its env, so the password is never on the docker argv.
    `export ADMIN_PASSWORD="$PW"; ` +
    `DOCKER_HOST=${VM_DOCKER_HOST} docker exec ` +
    `-e ADMIN_PASSWORD -e RESET_PASSWORD=true ${container} ` +
    `node /app/dist/scripts/bootstrap-admin.js >/dev/null 2>&1 && ` +
    `printf 'RL_SEEDED_PW=%s' "$PW"`
  );
}

async function runSeed(sshUser: string, sshHost: string, remote: string): Promise<string> {
  const { stdout } = await execFileP(
    'ssh',
    ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', `${sshUser}@${sshHost}`, remote],
    { maxBuffer: 1024 * 1024, timeout: 30_000 },
  );
  return stdout;
}

export async function seedEnvAdminPassword(
  sshUser: string,
  sshHost: string,
  slug: string,
): Promise<string | null> {
  try {
    const stdout = await runSeed(sshUser, sshHost, buildSeedRemote(slug));
    const pw = stdout.match(/RL_SEEDED_PW=(.+)$/m)?.[1];
    return pw !== undefined ? pw.trim() : null;
  } catch {
    return null;
  }
}

export type FixedSeedResult =
  | { ok: true; password: string }
  | { ok: false; reason: 'no_fixed_password' | 'seed_failed' };

/**
 * rl_env_signin_link variant: re-assert admin@local ONLY to the stable
 * RL_ADMIN_PASSWORD. When it is unset on the VM this refuses (never rotates
 * admin@local to a random rl-ci-<hex>, which would break a concurrent
 * rl_validate_ci re-login and any tester holding the stable password).
 */
export async function seedFixedEnvAdminPassword(
  sshUser: string,
  sshHost: string,
  slug: string,
  run: typeof runSeed = runSeed,
): Promise<FixedSeedResult> {
  let stdout: string;
  try {
    stdout = await run(sshUser, sshHost, buildSeedRemote(slug, true));
  } catch (err) {
    const out = (err as { stdout?: unknown }).stdout;
    const noFixed = typeof out === 'string' && out.includes('RL_NO_FIXED_PW');
    return { ok: false, reason: noFixed ? 'no_fixed_password' : 'seed_failed' };
  }
  const pw = stdout.match(/RL_SEEDED_PW=(.+)$/m)?.[1];
  return pw !== undefined ? { ok: true, password: pw.trim() } : { ok: false, reason: 'seed_failed' };
}
