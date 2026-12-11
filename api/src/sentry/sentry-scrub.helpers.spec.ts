import { REDACTED, scrubSecrets, scrubString } from './sentry-scrub.helpers';
import { scrubLogContent } from '../logs/logs-scrub.patterns';

const SECRET = 'S3CR3T-VALUE';

describe('scrubSecrets', () => {
  it.each([
    'authorization',
    'Authorization',
    'cookie',
    'access_token',
    'refresh_token',
    'id_token',
    'client_secret',
    'code_verifier',
    'password',
    'credentialsEncrypted',
    'code',
    'state',
  ])('redacts request.data.%s', (key) => {
    const event = { request: { data: { [key]: SECRET, keep: 'ok' } } };
    scrubSecrets(event);
    expect(event.request.data).toEqual({ [key]: REDACTED, keep: 'ok' });
  });

  it('redacts nested keys in extra, contexts and breadcrumbs', () => {
    const event = {
      extra: { job: { deep: { refreshToken: SECRET } } },
      contexts: { oauth: { client_secret: SECRET } },
      breadcrumbs: [{ data: { accessToken: SECRET } }],
    };
    scrubSecrets(event);
    expect(JSON.stringify(event)).not.toContain(SECRET);
    expect(event.extra.job.deep.refreshToken).toBe(REDACTED);
  });

  it('strips secret query params from URLs, query strings, messages and exception values', () => {
    const event = {
      request: {
        url: `https://rl.test/api/calendar-sync/oauth/google/callback?code=${SECRET}&state=${SECRET}&scope=openid`,
        query_string: `code=${SECRET}&state=${SECRET}`,
      },
      breadcrumbs: [
        {
          message: `GET /cb?code=${SECRET}`,
          data: { url: `/cb?access_token=${SECRET}` },
        },
      ],
      message: `callback failed for ?state=${SECRET}`,
      exception: {
        values: [
          { value: `token endpoint said {"refresh_token":"${SECRET}"}` },
        ],
      },
    };
    scrubSecrets(event);
    expect(JSON.stringify(event)).not.toContain(SECRET);
    expect(event.request.url).toContain('scope=openid');
  });

  it('redacts [name, value] query pairs', () => {
    const event = {
      request: {
        query_string: [
          ['code', SECRET],
          ['scope', 'openid'],
        ],
      },
    };
    scrubSecrets(event);
    expect(event.request.query_string).toEqual([
      ['code', REDACTED],
      ['scope', 'openid'],
    ]);
  });

  it("redacts a ['key', value] query pair and a { key } request param (ROK-2117)", () => {
    const event = {
      request: {
        query_string: [
          ['key', SECRET],
          ['appid', '440'],
        ],
        data: { key: SECRET, title: 'Hades' },
      },
    };
    scrubSecrets(event);
    expect(event.request.query_string).toEqual([
      ['key', REDACTED],
      ['appid', '440'],
    ]);
    expect(event.request.data).toEqual({ key: REDACTED, title: 'Hades' });
  });

  it('keeps a `key` field outside the request (ROK-2117)', () => {
    const event = { extra: { key: 'forever-raid-progress' } };
    scrubSecrets(event);
    expect(event.extra.key).toBe('forever-raid-progress');
  });

  it('keeps triage codes outside the request (Discord / Postgres `code`)', () => {
    const event = {
      extra: { code: 50007 },
      contexts: { response: { status_code: 500 } },
    };
    scrubSecrets(event);
    expect(event).toEqual({
      extra: { code: 50007 },
      contexts: { response: { status_code: 500 } },
    });
  });

  it('ROK-1592: transaction spans lose code + state in description, data and attributes', () => {
    const url =
      '/api/calendar-sync/oauth/google/callback?code=4/SPAN-CODE&state=SPAN-STATE';
    const event = {
      transaction: `GET ${url}`,
      spans: [
        {
          description: `GET ${url}`,
          data: {
            'http.url': url,
            'http.query': 'code=4/SPAN-CODE&state=SPAN-STATE',
            state: 'SPAN-STATE',
          },
          attributes: { 'url.full': `https://rl.test${url}` },
        },
      ],
    };
    const json = JSON.stringify(scrubSecrets(event));
    expect(json).not.toMatch(/SPAN-CODE|SPAN-STATE/);
    expect(json).toContain(`callback?code=${REDACTED}&state=${REDACTED}`);
  });

  it('returns the same event object and survives cycles without mutating them', () => {
    const extra: Record<string, unknown> = { token: SECRET };
    extra.self = extra;
    const event: { extra: unknown } = { extra };
    expect(scrubSecrets(event)).toBe(event);
    expect(extra.token).toBe(SECRET);
    expect(event.extra).toEqual({ token: REDACTED, self: '[circular]' });
  });

  it('ROK-1779: scrubs frozen caller-owned objects into copies without throwing', () => {
    const headers = Object.freeze({ authorization: `Bearer ${SECRET}` });
    const owned = Object.freeze({
      job: Object.freeze({ refreshToken: SECRET, note: 'keep' }),
      pairs: Object.freeze([Object.freeze(['access_token', SECRET])]),
    });
    const event: { request: unknown; extra: unknown } = {
      request: { headers, query_string: owned.pairs },
      extra: { owned },
    };
    expect(() => scrubSecrets(event)).not.toThrow();
    expect(JSON.stringify(event)).not.toContain(SECRET);
    expect(event.extra).toEqual({
      owned: {
        job: { refreshToken: REDACTED, note: 'keep' },
        pairs: [['access_token', REDACTED]],
      },
    });
    expect(headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(owned.job.refreshToken).toBe(SECRET);
    expect(owned.pairs[0]?.[1]).toBe(SECRET);
  });

  it('ROK-1779: never ships a value deeper than the depth bound unscrubbed', () => {
    let deep: Record<string, unknown> = { note: `?access_token=${SECRET}` };
    for (let i = 0; i < 30; i += 1) deep = { next: deep };
    const event: { extra: unknown } = { extra: deep };
    scrubSecrets(event);
    expect(JSON.stringify(event.extra)).not.toContain(SECRET);
    expect(JSON.stringify(event.extra)).toContain('[truncated]');
  });

  it('ROK-1779: an Error in extra is copied with its message scrubbed', () => {
    const err = new Error(`boom ?access_token=${SECRET}`);
    const event: { extra: unknown } = { extra: { err } };
    scrubSecrets(event);
    expect(JSON.stringify(event.extra)).not.toContain(SECRET);
    expect(JSON.stringify(event.extra)).toContain(
      `boom ?access_token=${REDACTED}`,
    );
    expect(err.message).toContain(SECRET);
  });

  it('ROK-1599: redacts the ICS subscribe-link token in the path', () => {
    const token = 'A'.repeat(21) + '_-' + 'b'.repeat(20);
    expect(scrubString(`GET /api/cal/u/${token}.ics`)).toBe(
      `GET /api/cal/u/${REDACTED}.ics`,
    );
  });

  it('scrubString leaves "error code=50007" prose alone', () => {
    expect(scrubString('Discord error code=50007')).toBe(
      'Discord error code=50007',
    );
  });

  it('ROK-1593: redacts a Google calendar id in a Calendar v3 path, keeps primary', () => {
    const base = 'https://www.googleapis.com/calendar/v3/calendars';
    const raw = `GET ${base}/fixture-owner%40example.test/events?timeMin=x`;
    const plain = `${base}/team-fixture@group.calendar.google.com/events/e1`;
    expect(scrubString(raw)).toBe(`GET ${base}/${REDACTED}/events?timeMin=x`);
    expect(scrubString(plain)).toBe(`${base}/${REDACTED}/events/e1`);
    expect(scrubString(`${base}/primary/events`)).toBe(
      `${base}/primary/events`,
    );
    expect(scrubString(`${base}/primaryfixture@example.test`)).toBe(
      `${base}/${REDACTED}`,
    );
  });

  it('ROK-1598: redacts the iCloud DSID in a CalDAV path, keeps the calendar id', () => {
    const p07 = 'https://p07-caldav.icloud.com/1234567/calendars/home/';
    const port = 'PROPFIND https://caldav.icloud.com:443/987654321/principal/';
    expect(scrubString(p07)).toBe(
      `https://p07-caldav.icloud.com/${REDACTED}/calendars/home/`,
    );
    expect(scrubString(port)).toBe(
      `PROPFIND https://caldav.icloud.com:443/${REDACTED}/principal/`,
    );
    const event = scrubSecrets({
      request: { data: { appPassword: 'abcd-efgh-ijkl-mnop' } },
      breadcrumbs: [{ data: { url: p07, Authorization: 'Basic cmFpZGVy' } }],
    });
    const text = JSON.stringify(event);
    expect(text).not.toContain('1234567');
    expect(text).not.toContain('abcd-efgh-ijkl-mnop');
    expect(text).not.toContain('cmFpZGVy');
    expect(text).toContain('/calendars/home/');
  });

  it('ROK-1593: a span description carrying a calendar id is scrubbed', () => {
    const event = scrubSecrets({
      spans: [
        {
          description:
            'GET https://www.googleapis.com/calendar/v3/calendars/boss-fixture@example.test/events',
        },
      ],
    });
    expect(JSON.stringify(event)).not.toContain('boss-fixture');
  });
});

describe('instrument.ts wiring', () => {
  it('beforeSend runs the scrub', async () => {
    const saved = {
      NODE_ENV: process.env.NODE_ENV,
      DISABLE_TELEMETRY: process.env.DISABLE_TELEMETRY,
      ENABLE_TELEMETRY: process.env.ENABLE_TELEMETRY,
    };
    process.env.NODE_ENV = 'production';
    process.env.ENABLE_TELEMETRY = 'true';
    delete process.env.DISABLE_TELEMETRY;
    jest.resetModules();
    jest.doMock('@sentry/nestjs', () => ({ init: jest.fn() }));
    await import('./instrument.js');
    const sentry = (await import('@sentry/nestjs')) as unknown as {
      init: jest.Mock;
    };
    process.env.NODE_ENV = saved.NODE_ENV;
    if (saved.DISABLE_TELEMETRY !== undefined)
      process.env.DISABLE_TELEMETRY = saved.DISABLE_TELEMETRY;
    if (saved.ENABLE_TELEMETRY === undefined)
      delete process.env.ENABLE_TELEMETRY;
    else process.env.ENABLE_TELEMETRY = saved.ENABLE_TELEMETRY;
    const options = sentry.init.mock.calls[0]?.[0] as {
      beforeSend: (e: object) => object;
    };
    const out = options.beforeSend({
      request: { headers: { authorization: `Bearer ${SECRET}` } },
    });
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });

  it('ROK-1833: no Valheim Link token survives a header, free text or an issue body', () => {
    const token = `rlvl_${'Ab3_-'.repeat(8)}xyz`;
    const event = scrubSecrets({
      request: {
        url: '/api/plugins/valheim/link/v1/messages/character',
        headers: { Authorization: `Bearer ${token}`, 'X-Debug': token },
        data: JSON.stringify({ token, serverId: '7' }),
      },
      message: `pasted ${token} into a note`,
      extra: { body: { issued: { token } } },
      exception: { values: [{ value: `boom ${token}` }] },
    });
    expect(JSON.stringify(event)).not.toContain('rlvl_');
    expect(scrubString(`a ${token} b`)).toBe(`a ${REDACTED} b`);
  });
});

describe('ROK-1955 companion device secrets', () => {
  const token = `rlcd_${'a'.repeat(43)}`;

  it('scrubs an rlcd_ token anywhere in a string', () => {
    expect(scrubString(`Authorization: Bearer ${token}`)).not.toContain(token);
  });

  it('scrubs deviceCode / userCode JSON values', () => {
    const out = scrubString('{"deviceCode":"abc123","userCode":"BCDF-GHJK"}');
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('BCDF-GHJK');
  });

  it('scrubs the user code from the preview path but keeps poll/decision', () => {
    expect(scrubString('GET /companion/v1/devices/link/BCDF-GHJK')).toBe(
      'GET /companion/v1/devices/link/[redacted]',
    );
    expect(scrubString('POST /companion/v1/devices/link/poll')).toBe(
      'POST /companion/v1/devices/link/poll',
    );
    expect(scrubString('POST /companion/v1/devices/link/preview')).toBe(
      'POST /companion/v1/devices/link/preview',
    );
    expect(scrubString('POST /companion/v1/devices/link/decision')).toBe(
      'POST /companion/v1/devices/link/decision',
    );
  });

  it('treats device_code / user_code keys as secret keys', () => {
    const event = scrubSecrets({
      extra: { deviceCode: 'abc', user_code: 'BCDFGHJK' },
    });
    expect(event.extra).toEqual({ deviceCode: REDACTED, user_code: REDACTED });
  });
});

describe('ROK-2117 `?key=` API keys (ITAD, Steam, Gemini)', () => {
  it('redacts the ITAD breadcrumb http.query, keeps appid', () => {
    const event = scrubSecrets({
      breadcrumbs: [
        {
          category: 'http',
          data: {
            url: 'https://api.isthereanydeal.com/games/lookup/v1',
            'http.query': `?key=${SECRET}&appid=440`,
          },
        },
      ],
    });
    expect(JSON.stringify(event)).not.toContain(SECRET);
    expect(event.breadcrumbs[0]?.data['http.query']).toBe(
      `?key=${REDACTED}&appid=440`,
    );
  });

  it('redacts a Steam URL key, keeps steamid', () => {
    expect(
      scrubString(`https://api.steampowered.com/x?key=${SECRET}&steamid=1`),
    ).toBe(`https://api.steampowered.com/x?key=${REDACTED}&steamid=1`);
  });

  it('redacts a Gemini generateContent key', () => {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/m';
    expect(scrubString(`POST ${url}:generateContent?key=${SECRET}`)).toBe(
      `POST ${url}:generateContent?key=${REDACTED}`,
    );
  });

  it.each(['api_key', 'apikey', 'api-key', 'API_KEY', 'key'])(
    'redacts the %s query param',
    (name) => {
      expect(scrubString(`/x?a=1&${name}=${SECRET}&b=2`)).toBe(
        `/x?a=1&${name}=${REDACTED}&b=2`,
      );
    },
  );

  it('redacts ?key= in a span description and its data', () => {
    const url = `https://api.steampowered.com/x?key=${SECRET}`;
    const event = scrubSecrets({
      spans: [{ description: `GET ${url}`, data: { 'url.full': url } }],
    });
    expect(JSON.stringify(event)).not.toContain(SECRET);
  });

  it.each(['?monkey=1', '?turkey=2&sort=key', '?sort=key', '/keys?keyword=x'])(
    'leaves %s alone',
    (query) => {
      expect(scrubString(query)).toBe(query);
    },
  );

  it.each(['key', 'apiKey', 'api_key', 'x-api-key'])(
    'redacts the JSON "%s" value',
    (name) => {
      expect(scrubString(`said {"${name}":"${SECRET}","ok":1}`)).toBe(
        `said {"${name}":"${REDACTED}","ok":1}`,
      );
    },
  );
});

/** Inputs both scrubbers must redact — the admin-log scrubber already did. */
const KEY_PARITY_INPUTS: ReadonlyArray<string> = [
  `GET https://api.isthereanydeal.com/games/lookup/v1?key=${SECRET}&appid=440`,
  `GET https://api.steampowered.com/x?key=${SECRET}&steamid=1`,
  `POST https://generativelanguage.googleapis.com/v1beta/models/m:generateContent?key=${SECRET}`,
  `GET /x?a=1&api_key=${SECRET}`,
  `GET /x?apikey=${SECRET}&b=2`,
  // ROK-2420: the Discord avatar proxy signature.
  `GET /discord-avatars/u/42/abcdef012345?size=64&e=1765497600&sig=${SECRET}`,
  `GET /discord-avatars/r/AAAAAAAAAAAAAAAAAAAAAA/abcdef012345?sig=${SECRET}&size=32`,
];

describe('ROK-2117 parity with the admin-log scrubber (logs-scrub.patterns)', () => {
  it.each(KEY_PARITY_INPUTS)('both scrubbers redact %s', (input) => {
    const fromLogs = scrubLogContent(input);
    const fromSentry = scrubString(input);
    expect(fromLogs).not.toContain(SECRET);
    expect(fromSentry).not.toContain(SECRET);
    // Same shape: only the value differs ([REDACTED] vs [redacted]).
    expect(fromSentry.toLowerCase()).toBe(fromLogs.toLowerCase());
  });
});

// ROK-2129 (Codex P1): a Blizzard character profile URL carries the realm
// slug and character name in its PATH; native-fetch spans and breadcrumbs
// record that URL, so the scrubber must redact the path segments.
describe('scrubString — Blizzard character profile paths (ROK-2129)', () => {
  it.each([
    'https://us.api.blizzard.com/profile/wow/character/elodie-forever?namespace=profile-forever-us&locale=en_US',
    'GET https://eu.api.blizzard.com/profile/wow/character/secret-realm/elodie',
    'https://us.api.blizzard.com/profile/wow/character/%C3%A9lodie-forever',
  ])('redacts the character segments of %s', (url) => {
    const out = scrubString(url);
    expect(out).toContain(`/profile/wow/character/${REDACTED}`);
    expect(out).not.toMatch(/elodie|secret-realm|%C3%A9/i);
  });

  it('keeps the namespace query and the route for triage', () => {
    expect(
      scrubString(
        'https://us.api.blizzard.com/profile/wow/character/elodie-forever/equipment?namespace=profile-forever-us',
      ),
    ).toBe(
      `https://us.api.blizzard.com/profile/wow/character/${REDACTED}?namespace=profile-forever-us`,
    );
  });

  it('redacts a breadcrumb and a span carrying the parity URL', () => {
    const url =
      'https://us.api.blizzard.com/profile/wow/character/hero0-forever?namespace=profile-forever-us';
    const event = {
      breadcrumbs: [{ category: 'http', data: { url, method: 'GET' } }],
      spans: [{ description: `GET ${url}`, data: { 'http.url': url } }],
    };
    expect(JSON.stringify(scrubSecrets(event))).not.toContain('hero0');
  });
});

describe('ROK-2263 backup-export token', () => {
  const token = `rlbx_${'b'.repeat(43)}`;

  it('scrubs an rlbx_ token anywhere in a string', () => {
    expect(scrubString(`clone failed with ${token} (401)`)).toBe(
      `clone failed with ${REDACTED} (401)`,
    );
  });
});

describe('TD L2808 URL userinfo (DATABASE_URL in a pg_restore error)', () => {
  it('redacts the password in a connection URL inside a command line', () => {
    const raw =
      'Command failed: pg_restore --clean --dbname=postgresql://u:s3cret@db:5432/rl /x.dump';
    const out = scrubString(raw);
    expect(out).not.toContain('s3cret');
    expect(out).toBe(
      `Command failed: pg_restore --clean --dbname=postgresql://${REDACTED}@db:5432/rl /x.dump`,
    );
  });

  it.each([
    ['redis://:s3cret@cache:6379', `redis://${REDACTED}@cache:6379`],
    ['https://bob:s3cret@host/p', `https://${REDACTED}@host/p`],
  ])('redacts the userinfo of %s', (raw, expected) => {
    expect(scrubString(raw)).toBe(expected);
  });

  it.each([
    'https://example.com/users/@handle',
    'https://example.com/x?mention=a@b.test',
    'mail fixture@example.test',
  ])('leaves %s (no userinfo) alone', (raw) => {
    expect(scrubString(raw)).toBe(raw);
  });

  it('scrubs a crafted 100k scheme-like string in linear time (no rescan per dot)', () => {
    // Unbounded `[a-z][a-z0-9+.-]*` restarted at every `\b` between dots and
    // rescanned to `://` — ~1.8 s here. A bounded scheme is a few ms.
    const raw = `${'a.'.repeat(25000)}://${'x'.repeat(50000)}`;
    const started = performance.now();
    const out = scrubString(raw);
    const elapsedMs = performance.now() - started;
    expect(out).toBe(raw);
    expect({ elapsedMs, under: elapsedMs < 250 }).toEqual({
      elapsedMs,
      under: true,
    });
  });

  it('scrubSecrets redacts it from an exception value', () => {
    const event = {
      exception: { values: [{ value: 'x postgres://a:s3cret@h/db' }] },
    };
    scrubSecrets(event);
    expect(event.exception.values[0]?.value).toBe(
      `x postgres://${REDACTED}@h/db`,
    );
  });
});

describe('ROK-2420 avatar proxy `sig` in every Sentry surface', () => {
  const url = `https://raid.example.test/api/discord-avatars/u/42/abcdef012345?size=64&e=1765497600&sig=${SECRET}`;

  it('redacts sig from the request, a breadcrumb, a span and the message', () => {
    const event = scrubSecrets({
      request: {
        url,
        query_string: `size=64&e=1765497600&sig=${SECRET}`,
      },
      breadcrumbs: [{ category: 'http', data: { url, method: 'GET' } }],
      spans: [{ description: `GET ${url}`, data: { 'http.url': url } }],
      message: `avatar proxy failed for ${url}`,
      extra: { url },
    });
    const out = JSON.stringify(event);
    expect(out).not.toContain(SECRET);
    expect(out).toContain(`sig=${REDACTED}`);
    // The route, size and expiry stay for triage.
    expect(out).toContain('/discord-avatars/u/42/abcdef012345?size=64');
  });

  it('redacts sig as a [name, value] query pair and an object key', () => {
    const event = {
      request: {
        query_string: [
          ['size', '64'],
          ['sig', SECRET],
        ],
        data: { sig: SECRET, size: '64' },
      },
      spans: [{ data: { 'http.query': { sig: SECRET } } }],
    };
    const out = scrubSecrets(event);
    expect(out.request.query_string).toEqual([
      ['size', '64'],
      ['sig', REDACTED],
    ]);
    expect(out.request.data).toEqual({ sig: REDACTED, size: '64' });
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });

  it('leaves a param that merely ends in sig alone', () => {
    expect(scrubString('/x?designsig=keep&msig=keep')).toBe(
      '/x?designsig=keep&msig=keep',
    );
  });
});

describe('ROK-2420 avatar proxy upstream fetch keeps the snowflake out', () => {
  const SNOWFLAKE = '123456789012345678';
  const cdn = `https://cdn.discordapp.com/avatars/${SNOWFLAKE}/0123456789abcdef0123456789abcdef.png?size=64`;

  it('redacts the Discord id from a fetch span, its breadcrumb and an error', () => {
    const event = scrubSecrets({
      breadcrumbs: [{ category: 'fetch', data: { url: cdn, method: 'GET' } }],
      spans: [
        {
          description: `GET ${cdn}`,
          data: { url: cdn, 'http.url': cdn, 'url.full': cdn },
        },
      ],
      exception: { values: [{ value: `fetch failed: ${cdn}` }] },
    });
    const out = JSON.stringify(event);
    expect(out).not.toContain(SNOWFLAKE);
    expect(out).toContain(`cdn.discordapp.com/avatars/${REDACTED}/0123`);
  });

  it('the admin-log scrubber redacts it too', () => {
    expect(scrubLogContent(`GET ${cdn}`)).not.toContain(SNOWFLAKE);
    expect(scrubString(`GET ${cdn}`)).not.toContain(SNOWFLAKE);
  });

  it('redacts the host-less `url.path` a fetch span records', () => {
    const path = `/avatars/${SNOWFLAKE}/0123456789abcdef0123456789abcdef.png`;
    const event = scrubSecrets({
      spans: [{ description: 'GET', data: { 'url.path': path } }],
    });
    const out = JSON.stringify(event);
    expect(out).not.toContain(SNOWFLAKE);
    expect(out).toContain(`"url.path":"/avatars/${REDACTED}/0123`);
    // Parity: the admin-log scrubber redacts the same host-less path alike.
    expect(scrubString(path).toLowerCase()).toBe(
      scrubLogContent(path).toLowerCase(),
    );
  });

  it.each([
    `/discord-avatars/u/${SNOWFLAKE}/abcdef012345?size=64`,
    '/avatars/12345678901234/0123.png',
    `/avatars-x/${SNOWFLAKE}/0123.png`,
    `/embed/avatars/0.png?id=${SNOWFLAKE}`,
  ])('leaves a non-avatar-id path alone in both scrubbers: %s', (input) => {
    expect(scrubString(input)).toBe(input);
    expect(scrubLogContent(input)).toBe(input);
  });
});
