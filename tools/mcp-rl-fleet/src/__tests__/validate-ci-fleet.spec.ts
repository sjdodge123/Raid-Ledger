// ROK-1466 — rl_validate_ci forwards `fleet` and `base_url` to validate-ci.sh.
//
// Two pure seams, no SSH:
//   * resolveArgs turns the `fleet` boolean into --fleet (same contract the
//     ROK-1467 booleans already follow).
//   * resolveInnerEnv builds the `KEY=value ` prefix that binds the runner's
//     e2e target. This is the half that actually fixes ROK-1466: exporting only
//     one of BASE_URL / API_URL / HEALTH_URL let validate-ci probe the fleet env
//     and then run the suite against a localhost that has no listener inside the
//     runner container.
//   * sanitizeBaseUrl is the injection gate — the value is interpolated into a
//     remote shell command.
import { describe, it, expect } from 'vitest';
import {
  envForSlug,
  resolveArgs,
  resolveInnerEnv,
  resolveSecretStdin,
  sanitizeBaseUrl,
  slugFromBaseUrl,
} from '../tools/validate-ci.js';

describe('rl_validate_ci resolveArgs — fleet', () => {
  it('maps fleet:true onto --fleet', () => {
    expect(resolveArgs({ fleet: true })).toEqual(['--fleet']);
  });

  it('composes --fleet with caller args, raw args first', () => {
    expect(resolveArgs({ args: ['--with-e2e'], fleet: true })).toEqual([
      '--with-e2e',
      '--fleet',
    ]);
  });

  it('does not duplicate --fleet when already passed raw', () => {
    expect(resolveArgs({ args: ['--fleet'], fleet: true })).toEqual(['--fleet']);
  });

  it('omits --fleet for false/undefined', () => {
    expect(resolveArgs({ fleet: false })).toEqual([]);
    expect(resolveArgs({})).toEqual([]);
  });
});

describe('sanitizeBaseUrl', () => {
  it('accepts an internal fleet-env hostname', () => {
    expect(sanitizeBaseUrl('http://rl-env-rok-1453-allinone')).toBe(
      'http://rl-env-rok-1453-allinone',
    );
  });

  it('accepts a slot subdomain over https', () => {
    expect(sanitizeBaseUrl('https://slot-3.gamernight.net')).toBe(
      'https://slot-3.gamernight.net',
    );
  });

  it('strips a trailing slash so <base>/api never doubles up', () => {
    expect(sanitizeBaseUrl('http://rl-env-x-allinone/')).toBe(
      'http://rl-env-x-allinone',
    );
  });

  it('rejects userinfo loudly instead of silently dropping it', () => {
    expect(() => sanitizeBaseUrl('http://user:pw@host')).toThrow(/userinfo/);
    expect(() => sanitizeBaseUrl('http://user@host')).toThrow(/userinfo/);
  });

  it('accepts IPv6 literals', () => {
    expect(sanitizeBaseUrl('http://[::1]:8080')).toBe('http://[::1]:8080');
    expect(sanitizeBaseUrl('http://[2001:db8::1]')).toBe('http://[2001:db8::1]');
  });

  it.each([
    'file:///etc/passwd',
    'http://host; rm -rf /',
    'http://host$(id)',
    'http://host`id`',
    'not-a-url',
    '',
  ])('rejects %s', (bad) => {
    expect(() => sanitizeBaseUrl(bad)).toThrow();
  });
});

describe('resolveInnerEnv', () => {
  const BASE = 'http://rl-env-rok-1453-allinone';

  it('is empty without a target so the default gate is unchanged', () => {
    expect(resolveInnerEnv({})).toBe('');
  });

  it('exports all three target vars, not just one', () => {
    const env = resolveInnerEnv({ baseUrl: BASE });
    expect(env).toContain(`BASE_URL='${BASE}'`);
    expect(env).toContain(`API_URL='${BASE}/api'`);
    expect(env).toContain(`HEALTH_URL='${BASE}/api/health'`);
    expect(env.endsWith(' ')).toBe(true);
  });

  // ROK-1846 c6: the inner command becomes the runner exec's Cmd, which Docker
  // exec events carry verbatim — no secret assignment may ever appear in it.
  it('never puts a PASSWORD/TOKEN/SECRET assignment in the inner command', () => {
    const env = resolveInnerEnv({ baseUrl: BASE, adminPassword: 'pw-secret', e2eScope: 'all' });
    expect(env).not.toMatch(/(PASSWORD|TOKEN|SECRET)=/);
    expect(env).not.toContain('pw-secret');
  });
});

describe('resolveSecretStdin (ROK-1846 c6, ROK-2339)', () => {
  it('is a no-op without a seeded password', () => {
    expect(resolveSecretStdin(null)).toEqual({ prefix: '', input: undefined });
    expect(resolveSecretStdin(undefined)).toEqual({ prefix: '', input: undefined });
  });

  it('never puts a password containing metacharacters on the remote command', () => {
    const s = resolveSecretStdin("a'b;c");
    expect(s?.prefix, 'the remote-command prefix must not carry the value').not.toContain("a'b;c");
    expect(s?.input).toBe("a'b;c\n");
  });
});

describe('envForSlug / slugFromBaseUrl', () => {
  it('derives the internal allinone hostname from a slug', () => {
    expect(envForSlug('rok-1453')).toBe('http://rl-env-rok-1453-allinone');
  });

  // W1: this is what makes `fleet:true + base_url` seed ADMIN_PASSWORD. Without
  // it the documented flow shipped none and global setup 401'd on 'password'.
  it('round-trips a slug through the internal hostname', () => {
    expect(slugFromBaseUrl(envForSlug('rok-1453'))).toBe('rok-1453');
    expect(slugFromBaseUrl(envForSlug('a-b-c'))).toBe('a-b-c');
  });

  it('returns null for a target that does not name a fleet env', () => {
    expect(slugFromBaseUrl('https://slot-3.gamernight.net')).toBeNull();
    expect(slugFromBaseUrl('http://other-host')).toBeNull();
    expect(slugFromBaseUrl('not-a-url')).toBeNull();
  });

  it('refuses a slug with characters that are not shell-boring', () => {
    expect(slugFromBaseUrl('http://rl-env-BAD_SLUG-allinone')).toBeNull();
    expect(slugFromBaseUrl('http://rl-env--allinone')).toBeNull();
  });
});
