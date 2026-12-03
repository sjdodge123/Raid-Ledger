import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { LogsService } from './logs.service';
import * as fs from 'node:fs';
import * as path from 'node:path';

jest.mock('node:fs');

const mockFs = fs as jest.Mocked<typeof fs>;

/**
 * ROK-2341: capability tokens carried in a URL path, not a query string.
 * The API runs without a global prefix (nginx strips `/api`), so each API
 * path appears both with and without it. [label, input, expected].
 */
const PATH_TOKEN_CASES: [string, string, string][] = [
  [
    'a poll share path in an nginx line',
    '1.2.3.4 - - "GET /p/poll/tok123 HTTP/1.1" 200',
    '1.2.3.4 - - "GET /p/poll/[REDACTED] HTTP/1.1" 200',
  ],
  [
    'a poll share path in a pino url field',
    '{"url":"/p/poll/abc?x=1","ok":1}',
    '{"url":"/p/poll/[REDACTED]?x=1","ok":1}',
  ],
  [
    'an invite path in a Referer header',
    'Referer: https://raid.example.net/i/AbC123#top',
    'Referer: https://raid.example.net/i/[REDACTED]#top',
  ],
  [
    'a hub invite page in a full URL',
    '"https://raid.example.net:8443/h/hubTok/x"',
    '"https://raid.example.net:8443/h/[REDACTED]/x"',
  ],
  [
    'a scheduling-poll share API path',
    'GET /api/scheduling-polls/share/s3cr3t 200',
    'GET /api/scheduling-polls/share/[REDACTED] 200',
  ],
  [
    'an unprefixed scheduling-poll join path',
    '{"url":"/scheduling-polls/share/s3cr3t/join"}',
    '{"url":"/scheduling-polls/share/[REDACTED]/join"}',
  ],
  [
    'a hub invites API path',
    'req=/api/hubs/invites/hT0k/join',
    'req=/api/hubs/invites/[REDACTED]/join',
  ],
  [
    'an unprefixed hub invites path',
    'GET /hubs/invites/hT0k',
    'GET /hubs/invites/[REDACTED]',
  ],
  [
    'an event invite API path',
    "('/api/invite/C0de/og')",
    "('/api/invite/[REDACTED]/og')",
  ],
  [
    'an unprefixed event invite path',
    'url=/invite/C0de,next',
    'url=/invite/[REDACTED],next',
  ],
  [
    'a calendar feed path',
    'GET /api/cal/u/feedTok.ics 200',
    'GET /api/cal/u/[REDACTED] 200',
  ],
  [
    'an unprefixed calendar feed path at line start',
    '/cal/u/feedTok.ics\n/i/second',
    '/cal/u/[REDACTED]\n/i/[REDACTED]',
  ],
  [
    'an invite path in a logfmt key:value field',
    'path:/i/abc url:/h/tok',
    'path:/i/[REDACTED] url:/h/[REDACTED]',
  ],
  [
    'a token followed by a pipe-delimited field',
    'GET /i/abc|200|x',
    'GET /i/[REDACTED]|200|x',
  ],
  [
    'a token followed by JSON braces',
    'GET /p/poll/abc}{"x":1}',
    'GET /p/poll/[REDACTED]}{"x":1}',
  ],
  [
    'a JWT-shaped path token, without a doubled bracket',
    'GET /i/eyJa.b.c 200',
    'GET /i/[REDACTED] 200',
  ],
];

/** Backlog 2938 fixtures: [label, input, expected]. */
const SCRUB_SHAPE_CASES: [string, string, string][] = [
  [
    'a JSON-quoted password',
    '{"level":30,"password":"hunter2","user":"bob"}',
    '{"level":30,"password":"[REDACTED]","user":"bob"}',
  ],
  ['a JSON-quoted token', '{"token": "abc.def"}', '{"token": "[REDACTED]"}'],
  [
    'a JSON-quoted secret with an escaped quote',
    '{"clientSecret":"s3c\\"ret","ok":true}',
    '{"clientSecret":"[REDACTED]","ok":true}',
  ],
  ['a JSON-quoted apiKey', '{"apiKey":"AIzaSy123"}', '{"apiKey":"[REDACTED]"}'],
  [
    'a JSON-quoted cookie header',
    '{"cookie":"rl_session=abc123"}',
    '{"cookie":"[REDACTED]"}',
  ],
  [
    'a bare JWT',
    'issued eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig-_Abc for user 1',
    'issued [REDACTED] for user 1',
  ],
  [
    'a ?key= query parameter',
    'GET /v1/maps?key=AIzaSyABC&lang=en HTTP/1.1',
    'GET /v1/maps?key=[REDACTED]&lang=en HTTP/1.1',
  ],
  [
    'a &key= query parameter',
    'GET /v1/maps?q=x&key=AIzaSyABC HTTP/1.1',
    'GET /v1/maps?q=x&key=[REDACTED] HTTP/1.1',
  ],
  [
    'a Cookie header',
    'Cookie: rl_session=abc123; theme=dark',
    'Cookie: [REDACTED]',
  ],
  [
    'a Set-Cookie header',
    'Set-Cookie: refresh=xyz; HttpOnly; Path=/',
    'Set-Cookie: [REDACTED]',
  ],
  [
    'an OAuth ?code= parameter',
    'GET /auth/discord/callback?code=AbC123&state=s1 HTTP/1.1',
    'GET /auth/discord/callback?code=[REDACTED]&state=s1 HTTP/1.1',
  ],
  [
    'an OAuth &code= parameter',
    'GET /auth/steam/callback?state=s1&code=AbC123',
    'GET /auth/steam/callback?state=s1&code=[REDACTED]',
  ],
  [
    'an OAuth ?code= inside a JSON string',
    '{"url":"/callback?code=abc","status":500}',
    '{"url":"/callback?code=[REDACTED]","status":500}',
  ],
  [
    'an event invite code in ?invite=',
    'GET /auth/first-time?invite=ABCDEF 200',
    'GET /auth/first-time?invite=[REDACTED] 200',
  ],
  [
    'an event invite code in &invite= inside a JSON string',
    '{"url":"/auth/success?next=1&invite=ABCDEF","ok":1}',
    '{"url":"/auth/success?next=1&invite=[REDACTED]","ok":1}',
  ],
  ['a bare ?token= query', 'GET /join?token=abc', 'GET /join?token=[REDACTED]'],
  [
    'a ?key= inside a JSON string',
    '{"url":"/v1/maps?key=AIzaSyABC","status":500}',
    '{"url":"/v1/maps?key=[REDACTED]","status":500}',
  ],
  [
    'a JSON-quoted x-api-key header',
    '{"x-api-key":"k-123","host":"a"}',
    '{"x-api-key":"[REDACTED]","host":"a"}',
  ],
  ['a JSON-quoted idToken', '{"idToken":"abc"}', '{"idToken":"[REDACTED]"}'],
  ['a JSON-quoted id_token', '{"id_token":"abc"}', '{"id_token":"[REDACTED]"}'],
  ['a JSON-quoted jwt', '{"jwt":"abc","ok":1}', '{"jwt":"[REDACTED]","ok":1}'],
  [
    'a pino-http set-cookie array',
    '{"set-cookie":["a=1; HttpOnly", "b=\\"2\\""],"x":1}',
    '{"set-cookie":["[REDACTED]"],"x":1}',
  ],
  ...PATH_TOKEN_CASES,
];

/** Repeat `unit` until the line is at least 200k chars. */
function line200k(unit: string): string {
  return unit.repeat(Math.ceil(200_000 / unit.length));
}

/**
 * Adversarial ~200k-char lines: every scrub rule's literal prefix repeated
 * with no terminator, plus the run shapes that were quadratic before.
 * `Cookie:` took 2.6 s and `-eyJa` 3.6 s before their fixes.
 */
const SCRUB_TIMING_CASES: [string, string][] = [
  ['-eyJa repeated', '-eyJa'.repeat(40000)],
  ['eyJ- repeated', 'eyJ-'.repeat(50000)],
  ['eyJa. repeated', 'eyJa.'.repeat(40000)],
  ['Cookie: repeated', 'Cookie:'.repeat(28571)],
  ...[
    'Set-Cookie:',
    'Cookie: ',
    '"password":"',
    '"password":',
    '"token": "',
    '"set-cookie":["',
    '"cookie":[',
    'eyJ',
    '?key=',
    '&api_key=',
    '?code=',
    '&code=',
    '?invite=',
    '&invite=',
    'DATABASE_URL=',
    'JWT_SECRET=',
    'password=',
    'access_token=',
    'token=',
    'secret=',
    'Authorization:',
    'Authorization: Bearer ',
    '/i/',
    ' /h/',
    '"/p/poll/',
    ' /api/hubs/invites/',
    ' https://a',
    ' https://a/i/',
    'path:/i/',
    ':/i/a|',
  ].map((prefix): [string, string] => [`${prefix} repeated`, line200k(prefix)]),
];

/** Look-alikes the shaped scrub rules must leave alone: [label, input]. */
const SCRUB_SHAPE_NEGATIVES: [string, string][] = [
  ['prose mentioning code', 'the code is ready for review'],
  ['an eyJ fragment without dots', 'token prefix eyJustAWord seen'],
  ['look-alike query keys', 'GET /search?keyboard=us&monkey=1&barcode=9'],
  ['prose mentioning a cookie', 'missing cookie: please sign in again'],
  ['an /i/ segment mid-path', 'GET /api/x/i/y 200'],
  ['an /h/ segment mid-path', '{"url":"/api/foo/h/bar"}'],
  ['an invite word mid-path', 'GET /api/events/invite/x 200'],
  ['a bare /i/ with no token', 'GET /i/ 404'],
  ['an already-redacted path token', 'GET /i/[REDACTED] 200'],
  ['a hub-scoped invites list route', 'GET /api/hubs/12/invites 200'],
  ['a public lineup share page', 'GET /p/lineup/raid-night 200'],
  ['a public guild share page', 'GET /p/guild/my-guild 200'],
  [
    'a Nest route-mapping boot line',
    'Mapped {/hubs/invites/:token/join, POST} route',
  ],
  ['a Nest invite route-mapping line', 'Mapped {/invite/:code/og, GET} route'],
];

function describeLogsService() {
  let service: LogsService;
  const testLogDir = '/tmp/test-logs';

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LogsService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'LOG_DIR') return testLogDir;
              return undefined;
            }),
          },
        },
      ],
    }).compile();

    service = module.get<LogsService>(LogsService);
  });

  function describeScrubContent() {
    it('should redact DATABASE_URL values', () => {
      const input = 'Connecting to DATABASE_URL=postgresql://user:pass@host/db';
      const result = service.scrubContent(input);
      expect(result).toBe('Connecting to DATABASE_URL=[REDACTED]');
    });

    it('should redact JWT_SECRET values', () => {
      const input = 'JWT_SECRET=super-secret-key loaded';
      const result = service.scrubContent(input);
      expect(result).toBe('JWT_SECRET=[REDACTED] loaded');
    });

    it('should redact password= values', () => {
      const input = 'Login attempt password=hunter2 from 10.0.0.1';
      const result = service.scrubContent(input);
      expect(result).toBe('Login attempt password=[REDACTED] from 10.0.0.1');
    });

    it('should redact sensitive token= values', () => {
      const input = 'Using access_token=abc123xyz for auth';
      const result = service.scrubContent(input);
      expect(result).toBe('Using access_token=[REDACTED] for auth');
    });

    it('should redact a bare token= query parameter in an access-log line', () => {
      const input =
        '10.0.0.1 - - "GET /api/auth/steam/link?token=eyJhbGciOi.payload.sig HTTP/1.1" 302';
      const result = service.scrubContent(input);
      expect(result).toBe(
        '10.0.0.1 - - "GET /api/auth/steam/link?token=[REDACTED] HTTP/1.1" 302',
      );
    });

    it('should redact token= when it is not the first query parameter', () => {
      const result = service.scrubContent(
        'GET /x?returnTo=/p&token=abc.def.ghi',
      );
      expect(result).toBe('GET /x?returnTo=/p&token=[REDACTED]');
    });

    it('should not redact innocuous token references', () => {
      const input = 'Pagination next_token=abc123 session_token=xyz';
      const result = service.scrubContent(input);
      expect(result).toBe(input);
    });

    it('should redact secret= values', () => {
      const input = 'Using secret=mysecret for signing';
      const result = service.scrubContent(input);
      expect(result).toBe('Using secret=[REDACTED] for signing');
    });

    it('should redact Authorization header values', () => {
      const input = 'Header Authorization: Bearer eyJhbGciOiJIUzI1NiJ9';
      const result = service.scrubContent(input);
      expect(result).toBe('Header Authorization: [REDACTED]');
    });

    it('should handle multiple sensitive values in one line', () => {
      const input = 'DATABASE_URL=postgres://x password=y JWT_SECRET=z';
      const result = service.scrubContent(input);
      expect(result).not.toContain('postgres://x');
      expect(result).not.toContain('password=y');
      expect(result).not.toContain('JWT_SECRET=z');
    });

    it('should leave non-sensitive content unchanged', () => {
      const input = 'Server started on port 3000\nReady to accept connections';
      const result = service.scrubContent(input);
      expect(result).toBe(input);
    });
  }
  describe('scrubContent', () => describeScrubContent());

  /** Backlog 2938: secret shapes the key=value patterns used to miss. */
  function describeScrubContentShapes() {
    it.each(SCRUB_SHAPE_CASES)(
      'should redact %s',
      (_label, input, expected) => {
        expect(service.scrubContent(input)).toBe(expected);
      },
    );

    it.each(SCRUB_SHAPE_NEGATIVES)(
      'should leave %s unchanged',
      (_label, input) => {
        expect(service.scrubContent(input)).toBe(input);
      },
    );

    it.each(SCRUB_TIMING_CASES)(
      'should scrub a 200k-char %s line in linear time',
      (_label, input) => {
        const startedAt = Date.now();
        service.scrubContent(input);
        expect(Date.now() - startedAt).toBeLessThan(1000);
      },
    );
  }
  describe('scrubContent shapes', () => describeScrubContentShapes());

  function describeListLogFiles() {
    it('should list .log files sorted newest first', () => {
      const older = new Date('2026-01-01T00:00:00Z');
      const newer = new Date('2026-02-01T00:00:00Z');

      (mockFs.readdirSync as jest.Mock).mockReturnValue([
        'api.log',
        'nginx.log',
        'README.txt',
      ]);
      (mockFs.statSync as jest.Mock).mockImplementation((filepath: string) => {
        if (filepath.includes('api.log')) {
          return { size: 100, mtime: older, isFile: () => true };
        }
        return { size: 200, mtime: newer, isFile: () => true };
      });

      const result = service.listLogFiles();
      expect(result).toHaveLength(2);
      expect(result[0]?.filename).toBe('nginx.log');
      expect(result[0]?.service).toBe('nginx');
      expect(result[1]?.filename).toBe('api.log');
      expect(result[1]?.service).toBe('api');
    });

    it('should filter by service when specified', () => {
      (mockFs.readdirSync as jest.Mock).mockReturnValue([
        'api.log',
        'nginx.log',
      ]);
      (mockFs.statSync as jest.Mock).mockReturnValue({
        size: 100,
        mtime: new Date(),
        isFile: () => true,
      });

      const result = service.listLogFiles('api');
      expect(result).toHaveLength(1);
      expect(result[0]?.service).toBe('api');
    });

    it('should include .log.gz files', () => {
      (mockFs.readdirSync as jest.Mock).mockReturnValue([
        'api-2026-01-01.log.gz',
      ]);
      (mockFs.statSync as jest.Mock).mockReturnValue({
        size: 50,
        mtime: new Date(),
        isFile: () => true,
      });

      const result = service.listLogFiles();
      expect(result).toHaveLength(1);
      expect(result[0]?.service).toBe('api');
    });

    it('should return empty array when directory does not exist', () => {
      (mockFs.readdirSync as jest.Mock).mockImplementation(() => {
        throw new Error('ENOENT');
      });

      const result = service.listLogFiles();
      expect(result).toHaveLength(0);
    });
  }
  describe('listLogFiles', () => describeListLogFiles());

  function describeGetValidatedPath() {
    it('should reject path traversal with ..', () => {
      expect(() => service.getValidatedPath('../etc/passwd')).toThrow(
        'Invalid filename',
      );
    });

    it('should reject filenames with slashes', () => {
      expect(() => service.getValidatedPath('foo/bar.log')).toThrow(
        'Invalid filename',
      );
    });

    it('should reject filenames with backslashes', () => {
      expect(() => service.getValidatedPath('foo\\bar.log')).toThrow(
        'Invalid filename',
      );
    });

    it('should throw NotFoundException for missing file', () => {
      (mockFs.existsSync as jest.Mock).mockReturnValue(false);

      expect(() => service.getValidatedPath('api-missing.log')).toThrow(
        'Log file not found',
      );
    });

    it('should return path for valid file', () => {
      const expectedPath = path.join(testLogDir, 'api.log');
      (mockFs.realpathSync as unknown as jest.Mock).mockImplementation(
        (p: string) => p,
      );
      (mockFs.existsSync as jest.Mock).mockReturnValue(true);
      (mockFs.statSync as jest.Mock).mockReturnValue({
        isFile: () => true,
      });

      const result = service.getValidatedPath('api.log');
      expect(result).toBe(expectedPath);
    });
  }
  describe('getValidatedPath', () => describeGetValidatedPath());
}
describe('LogsService', () => describeLogsService());
