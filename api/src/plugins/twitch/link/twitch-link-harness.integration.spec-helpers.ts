/**
 * ROK-2416 — the shared lifecycle of the Twitch link integration specs
 * (`twitch-link.integration.spec.ts`, `twitch-link-callback.integration.spec.ts`).
 *
 * Per TESTING.md: `getTestApp()` once, `truncateAllTables()` in `beforeEach`,
 * no `afterAll` truncate. Each test starts with the twitch plugin active and
 * Twitch credentials present; mocks are restored after every test.
 */
import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { truncateAllTables } from '../../../common/testing/integration-helpers';
import { defined } from '../../../common/testing/narrow';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { LINK_REQUEST_EXPIRED_MESSAGE } from '../../../auth/link-nonce.service';
import {
  errorLanding,
  makeMember,
  setCredentials,
  setPluginActive,
  type Member,
} from './twitch-link.integration.spec-helpers';

export interface LinkHarness {
  readonly app: TestApp;
  readonly redis: Redis;
  /** Username of the member most recently made by `member()`. */
  readonly lastName: string;
  member(): Promise<Member>;
}

/** Register the hooks; read `app`/`redis` only inside tests. */
export function useTwitchLinkHarness(prefix: string): LinkHarness {
  let testApp: TestApp | undefined;
  let redis: Redis | undefined;
  let seq = 0;

  beforeAll(async () => {
    testApp = await getTestApp();
    redis = testApp.app.get<Redis>(REDIS_CLIENT);
  });

  beforeEach(async () => {
    const app = defined(testApp, 'test app');
    app.seed = await truncateAllTables(app.db);
    await setPluginActive(app, true);
    setCredentials(app, true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const harness: LinkHarness = {
    get app() {
      return defined(testApp, 'test app (read before beforeAll)');
    },
    get redis() {
      return defined(redis, 'redis (read before beforeAll)');
    },
    get lastName() {
      return `${prefix}-${seq}`;
    },
    member() {
      seq += 1;
      return makeMember(harness.app, `${prefix}-${seq}`);
    },
  };
  return harness;
}

/** The landing of a refused / stale link request. */
export const expiredLanding = (): string =>
  errorLanding(LINK_REQUEST_EXPIRED_MESSAGE);

const LEVELS = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const;

function show(arg: unknown): string {
  if (arg instanceof Error) return `${arg.message}\n${arg.stack ?? ''}`;
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
}

/** Spy on every Logger level; the returned fn gives all logged text so far. */
export function spyLogger(): () => string {
  const spies: jest.SpyInstance[] = LEVELS.flatMap((level) => [
    jest.spyOn(Logger.prototype, level),
    jest.spyOn(Logger, level),
  ]);
  return () =>
    spies
      .flatMap((s) => s.mock.calls.flat().map((arg: unknown) => show(arg)))
      .join('\n');
}
