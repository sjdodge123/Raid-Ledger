/**
 * ROK-2266 AC1–AC3 — realmed Classic guild URL, defensive roster mapping,
 * and the D5 outcomes (404 / 403 / 429 backoff / other non-2xx). `fetch` is
 * always mocked: no spec reaches Blizzard (AC16).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import {
  buildClassicGuildUrl,
  fetchClassicGuildRoster,
  fetchClassicGuildSummary,
  mapClassicGuildRoster,
  type ClassicGuildTarget,
} from './classic-guild.fetch';

jest.mock('@sentry/nestjs', () => ({
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));

const FIXTURE: unknown = JSON.parse(
  readFileSync(
    join(__dirname, '__fixtures__', 'classic-guild-roster.json'),
    'utf8',
  ),
);

const TARGET: ClassicGuildTarget = {
  region: 'us',
  realmSlug: 'whitemane',
  guildSlug: 'guild01',
  prefix: 'classic1x',
};

const logger = { warn: jest.fn() };
const delay = jest.fn<Promise<void>, [number]>(() => Promise.resolve());
let fetchSpy: jest.SpyInstance;

function reply(
  status: number,
  body: unknown = {},
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), { status, headers });
}

function queue(...responses: Response[]): void {
  for (const res of responses) fetchSpy.mockResolvedValueOnce(res);
}

beforeEach(() => {
  fetchSpy = jest.spyOn(global, 'fetch');
  logger.warn.mockClear();
  delay.mockClear();
  jest.mocked(Sentry.captureException).mockClear();
});

afterEach(() => fetchSpy.mockRestore());

describe('buildClassicGuildUrl (AC1)', () => {
  it('builds the realmed roster URL under the game-row namespace', () => {
    const url = buildClassicGuildUrl(
      {
        region: 'us',
        realmSlug: 'Dream-Scythe',
        guildSlug: 'My-Guild',
        prefix: 'classicann',
      },
      '/roster',
    );
    expect(url).toBe(
      'https://us.api.blizzard.com/data/wow/guild/dream-scythe/my-guild/roster?namespace=profile-classicann-us&locale=en_US',
    );
  });

  it('builds the summary URL with an empty suffix', () => {
    expect(buildClassicGuildUrl({ ...TARGET, region: 'eu' }, '')).toBe(
      'https://eu.api.blizzard.com/data/wow/guild/whitemane/guild01?namespace=profile-classic1x-eu&locale=en_US',
    );
  });

  it.each(['..', '.', 'a/b', 'a%2e', 'my guild', 'a', 'x'.repeat(65)])(
    'rejects guild slug %p',
    (guildSlug) => {
      expect(() =>
        buildClassicGuildUrl({ ...TARGET, guildSlug }, '/roster'),
      ).toThrow(BadRequestException);
    },
  );

  it.each(['..', '.', 'a/b', 'a%2e', 'dream scythe', 'a', 'x'.repeat(65)])(
    'rejects realm slug %p',
    (realmSlug) => {
      expect(() =>
        buildClassicGuildUrl({ ...TARGET, realmSlug }, '/roster'),
      ).toThrow(BadRequestException);
    },
  );

  it.each(['evil.example', 'u', 'us/x'])('rejects region %p', (region) => {
    expect(() => buildClassicGuildUrl({ ...TARGET, region }, '')).toThrow(
      BadRequestException,
    );
  });
});

describe('mapClassicGuildRoster (AC2)', () => {
  it('maps the anonymised connected-realm fixture with per-member realms', () => {
    expect(mapClassicGuildRoster(FIXTURE)).toEqual({
      blizzardGuildId: 1001,
      members: [
        {
          name: 'Char01',
          level: 60,
          classId: 1,
          rank: 4,
          blizzardId: 1002,
          realmSlug: 'whitemane',
        },
        {
          name: 'Char02',
          level: 1,
          classId: 1,
          rank: 3,
          blizzardId: 1003,
          realmSlug: 'bigglesworth',
        },
      ],
    });
  });

  it.each<[string, unknown]>([
    [
      'no character.realm',
      { character: { name: 'A', id: 1, level: 5 }, rank: 1 },
    ],
    [
      'an empty realm slug',
      { character: { name: 'A', level: 5, realm: { slug: ' ' } }, rank: 1 },
    ],
    [
      'no name',
      { character: { id: 1, level: 5, realm: { slug: 'r1' } }, rank: 1 },
    ],
    ['no level', { character: { name: 'A', realm: { slug: 'r1' } }, rank: 1 }],
    ['no rank', { character: { name: 'A', level: 5, realm: { slug: 'r1' } } }],
  ])('drops a member with %s', (_label, entry) => {
    const body = { guild: { id: 5 }, members: [entry] };
    expect(mapClassicGuildRoster(body)).toEqual({
      blizzardGuildId: 5,
      members: [],
    });
  });
});

describe('mapClassicGuildRoster — fallbacks (AC2)', () => {
  it('keeps a member without class or id as nulls', () => {
    const body = {
      members: [
        { character: { name: 'A', level: 5, realm: { slug: 'R1' } }, rank: 0 },
      ],
    };
    expect(mapClassicGuildRoster(body).members).toEqual([
      {
        name: 'A',
        level: 5,
        classId: null,
        rank: 0,
        blizzardId: null,
        realmSlug: 'r1',
      },
    ]);
  });

  it.each([null, [], 'x', { members: 'nope' }])(
    'yields an empty roster for %p',
    (body) => {
      expect(mapClassicGuildRoster(body)).toEqual({
        blizzardGuildId: null,
        members: [],
      });
    },
  );
});

describe('fetchClassicGuildRoster (AC3)', () => {
  it('sends the bearer token to the realmed URL and maps a 200', async () => {
    queue(reply(200, FIXTURE));
    const out = await fetchClassicGuildRoster(TARGET, 'tok', { logger, delay });
    expect(out.kind === 'found' ? out.value.members.length : -1).toBe(2);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://us.api.blizzard.com/data/wow/guild/whitemane/guild01/roster?namespace=profile-classic1x-us&locale=en_US',
      { headers: { Authorization: 'Bearer tok' } },
    );
  });

  it('maps a 404 to not_found', async () => {
    queue(reply(404));
    await expect(
      fetchClassicGuildRoster(TARGET, 'tok', { logger, delay }),
    ).resolves.toEqual({
      kind: 'not_found',
    });
  });

  it('maps a per-guild 403 to unavailable without Sentry or a throw', async () => {
    queue(reply(403));
    await expect(
      fetchClassicGuildRoster(TARGET, 'tok', { logger, delay }),
    ).resolves.toEqual({
      kind: 'unavailable',
    });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});

describe('fetchClassicGuildRoster — 429 backoff (AC3)', () => {
  it('retries 429, 429 then returns the 200 roster (three calls, 1 s then 2 s)', async () => {
    queue(reply(429), reply(429), reply(200, FIXTURE));
    const out = await fetchClassicGuildRoster(TARGET, 'tok', { logger, delay });
    expect(out.kind).toBe('found');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(delay.mock.calls).toEqual([[1000], [2000]]);
  });

  it('honours Retry-After seconds, clamped to 30 s', async () => {
    queue(
      reply(429, {}, { 'retry-after': '3' }),
      reply(429, {}, { 'retry-after': '600' }),
      reply(200, FIXTURE),
    );
    await fetchClassicGuildRoster(TARGET, 'tok', { logger, delay });
    expect(delay.mock.calls).toEqual([[3000], [30000]]);
  });

  it('gives up as rate_limited after four 429s (1 s, 2 s, 4 s waits)', async () => {
    queue(reply(429), reply(429), reply(429), reply(429));
    await expect(
      fetchClassicGuildRoster(TARGET, 'tok', { logger, delay }),
    ).resolves.toEqual({
      kind: 'rate_limited',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(delay.mock.calls).toEqual([[1000], [2000], [4000]]);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});

describe('fetchClassicGuildRoster — failures (AC3)', () => {
  it('throws a 502 on a 500', async () => {
    queue(reply(500));
    await expect(
      fetchClassicGuildRoster(TARGET, 'tok', { logger, delay }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('never calls fetch for an invalid slug', async () => {
    await expect(
      fetchClassicGuildRoster({ ...TARGET, guildSlug: '..' }, 'tok', {
        logger,
        delay,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('fetchClassicGuildSummary (D10)', () => {
  it('maps id, founded date and faction from a 200', async () => {
    queue(
      reply(200, {
        id: 1001,
        created_timestamp: Date.UTC(2020, 5, 1),
        faction: { type: 'HORDE' },
      }),
    );
    await expect(
      fetchClassicGuildSummary(TARGET, 'tok', { logger, delay }),
    ).resolves.toEqual({
      kind: 'found',
      value: {
        blizzardGuildId: 1001,
        foundedAt: new Date(Date.UTC(2020, 5, 1)),
        faction: 'Horde',
      },
    });
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      'https://us.api.blizzard.com/data/wow/guild/whitemane/guild01?namespace=profile-classic1x-us&locale=en_US',
    );
  });

  it.each<[number, string]>([
    [404, 'not_found'],
    [403, 'unavailable'],
  ])('maps a %i to %s', async (status, kind) => {
    queue(reply(status));
    await expect(
      fetchClassicGuildSummary(TARGET, 'tok', { logger, delay }),
    ).resolves.toEqual({ kind });
  });
});
