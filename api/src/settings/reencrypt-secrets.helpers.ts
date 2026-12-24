/**
 * ROK-2341: `scripts/reencrypt-settings.ts` takes its two keys from the
 * environment, never from argv. Every uid in the container can read
 * /proc/<pid>/cmdline; only the process owner (and root) can read
 * /proc/<pid>/environ. The new key is the live JWT_SECRET, which also signs
 * JWTs and encrypts settings and calendar credentials.
 */
export const REENCRYPT_OLD_SECRET_ENV = 'REENCRYPT_OLD_SECRET';
export const REENCRYPT_NEW_SECRET_ENV = 'REENCRYPT_NEW_SECRET';

const RETIRED_FLAGS = ['--old-secret', '--new-secret'];

export type ReencryptSecrets =
  | { ok: true; oldSecret: string; newSecret: string }
  | { ok: false; error: string };

function isRetiredFlag(arg: string): boolean {
  return RETIRED_FLAGS.some(
    (flag) => arg === flag || arg.startsWith(`${flag}=`),
  );
}

/** Read the old/new keys from `env`; refuse the retired argv flags. */
export function readReencryptSecrets(
  env: NodeJS.ProcessEnv,
  argv: readonly string[],
): ReencryptSecrets {
  if (argv.some(isRetiredFlag)) {
    return {
      ok: false,
      error: `--old-secret/--new-secret are no longer accepted (argv is readable by every user); set ${REENCRYPT_OLD_SECRET_ENV} and ${REENCRYPT_NEW_SECRET_ENV} instead`,
    };
  }
  const oldSecret = env[REENCRYPT_OLD_SECRET_ENV];
  const newSecret = env[REENCRYPT_NEW_SECRET_ENV];
  if (!oldSecret) {
    return { ok: false, error: `${REENCRYPT_OLD_SECRET_ENV} is required` };
  }
  if (!newSecret) {
    return { ok: false, error: `${REENCRYPT_NEW_SECRET_ENV} is required` };
  }
  return { ok: true, oldSecret, newSecret };
}
