/**
 * TDB A1 — scrubbing must be idempotent. The `?key=` / `?code=` / `?invite=`
 * value class stopped at `]` but not `[`, so an already-scrubbed
 * `?code=[REDACTED]` re-matched `[REDACTED` and became `[REDACTED]]`. The same
 * happened on a FIRST pass whenever the bare-JWT rule ran first and left
 * `?code=[REDACTED]` behind for the query-parameter rule.
 */
import { scrubLogContent } from './logs-scrub.patterns';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlLXNpZ25hdHVyZQ';

describe('scrubLogContent — idempotent query-parameter rules', () => {
  it.each([
    ['?key=', 'GET /api/x?key=abc123secret HTTP/1.1'],
    ['&api_key=', 'GET /api/x?a=1&api_key=abc123secret HTTP/1.1'],
    ['?code=', 'GET /auth/discord/callback?code=oauthCode123 HTTP/1.1'],
    ['?invite=', 'GET /auth/success?invite=inviteCode99 HTTP/1.1'],
  ])('a second pass leaves a scrubbed %s value unchanged', (_label, line) => {
    const once = scrubLogContent(line);
    expect(once).toContain('=[REDACTED] HTTP');
    expect(scrubLogContent(once)).toBe(once);
  });

  it.each(['key', 'code', 'invite'])(
    'a JWT in ?%s= is scrubbed once, with no stray closing bracket',
    (param) => {
      const line = `"url":"/cb?${param}=${JWT}","status":200`;
      const once = scrubLogContent(line);
      expect(once).toBe(`"url":"/cb?${param}=[REDACTED]","status":200`);
      expect(scrubLogContent(once)).toBe(once);
    },
  );

  it.each(['key', 'code', 'invite'])(
    'a ?%s= value that starts with `[` is still redacted, once',
    (param) => {
      const line = `GET /api/x?${param}=[abc123secret HTTP/1.1`;
      const once = scrubLogContent(line);
      expect(once).toBe(`GET /api/x?${param}=[REDACTED] HTTP/1.1`);
      expect(scrubLogContent(once)).toBe(once);
    },
  );
});

describe('scrubLogContent — ROK-2420 avatar proxy signature', () => {
  const SIG = 'q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c';

  it.each([
    [
      `GET /discord-avatars/u/42/abcdef012345?size=64&e=1765497600&sig=${SIG} HTTP/1.1`,
    ],
    [
      `"url":"/discord-avatars/u/42/abcdef012345?sig=${SIG}&size=64","status":200`,
    ],
  ])('redacts sig in a log-export line, once: %s', (line) => {
    const once = scrubLogContent(line);
    expect(once).not.toContain(SIG);
    expect(once).toContain('sig=[REDACTED]');
    expect(scrubLogContent(once)).toBe(once);
  });

  it.each([
    'https://cdn.discordapp.com/avatars/123456789012345678/0123abcd.png?size=64',
    '"url.path":"/avatars/123456789012345678/0123abcd.png"',
  ])('redacts the Discord id in an avatar CDN path: %s', (line) => {
    const once = scrubLogContent(line);
    expect(once).not.toContain('123456789012345678');
    expect(once).toContain('/avatars/[REDACTED]/0123abcd.png');
    expect(scrubLogContent(once)).toBe(once);
  });

  it('keeps a JSON closing quote after a scrubbed sig', () => {
    expect(scrubLogContent(`"url":"/a?sig=${SIG}","s":1`)).toBe(
      '"url":"/a?sig=[REDACTED]","s":1',
    );
  });
});
