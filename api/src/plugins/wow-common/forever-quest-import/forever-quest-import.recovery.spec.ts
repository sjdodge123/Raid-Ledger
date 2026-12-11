/**
 * ROK-2143 review M1 — a stored `running` report with no run behind it (the
 * process died mid-run) settles as `failed` "interrupted": at boot, and on a
 * status read once the marker is past the stale cut-off. Also: the stale-marker
 * predicates, and a mid-run kill switch ends `failed` without a Sentry event.
 */
import * as Sentry from '@sentry/nestjs';
import { ConflictException } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../../drizzle/schema';
import type { SettingsService } from '../../../settings/settings.service';
import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type { BlizzardAuthService } from '../blizzard-auth.service';
import type { DungeonQuestsService } from '../dungeon-quests.service';
import { WOW_FOREVER_QUEST_IMPORT_STATUS_KEY } from '../forever.settings';
import { FOREVER_QUEST_IMPORT_OFF_MESSAGE } from './forever-quest-import-switch';
import { QuestImportCrawl } from './forever-quest-import.crawl';
import {
  FOREVER_QUEST_IMPORT_INTERRUPTED_MESSAGE,
  FOREVER_QUEST_IMPORT_STALE_RUNNING_MS,
  QuestImportAbort,
  emptyQuestImportReport,
  type ForeverQuestImportReport,
} from './forever-quest-import.report';
import {
  ForeverQuestImportService,
  isDeadRunningMarker,
  isLiveRunningMarker,
} from './forever-quest-import.service';

jest.mock('./blizzard-quest.repo', () => ({
  listStaleQuestIds: jest.fn().mockResolvedValue([]),
  upsertBlizzardQuests: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

const NOW = new Date('2026-11-09T12:00:00.000Z');
const store = new Map<string, string>();
let runSpy: jest.SpyInstance | undefined;
let settingsGet: jest.Mock;

function runningReport(ageMs: number): ForeverQuestImportReport {
  return {
    ...emptyQuestImportReport(),
    status: 'running',
    runId: 'run-1',
    startedAt: new Date(NOW.getTime() - ageMs).toISOString(),
  };
}

function storeReport(report: ForeverQuestImportReport): void {
  store.set(WOW_FOREVER_QUEST_IMPORT_STATUS_KEY, JSON.stringify(report));
}

function storedReport(): ForeverQuestImportReport {
  const raw = store.get(WOW_FOREVER_QUEST_IMPORT_STATUS_KEY);
  if (raw === undefined) throw new Error('expected a stored report');
  return JSON.parse(raw) as ForeverQuestImportReport;
}

/** `http: false` = a `createApplicationContext` script (no HTTP adapter). */
/** `blizzardActive` as a function: the plugin flips on after boot. */
function build({
  http = true,
  blizzardActive = true,
}: {
  http?: boolean;
  blizzardActive?: boolean | (() => boolean);
} = {}): ForeverQuestImportService {
  const blizzardOn = (): boolean =>
    typeof blizzardActive === 'function' ? blizzardActive() : blizzardActive;
  const where = jest.fn().mockResolvedValue([]);
  const db = {
    select: () => ({ from: () => ({ where }) }),
  } as unknown as PostgresJsDatabase<typeof schema>;
  const settings = {
    get: (settingsGet = jest.fn((k: string) =>
      Promise.resolve(store.get(k) ?? null),
    )),
    set: jest.fn((k: string, v: string) => {
      store.set(k, v);
      return Promise.resolve();
    }),
    isBlizzardConfigured: jest.fn().mockResolvedValue(true),
  } as unknown as SettingsService;
  const auth = {
    getAccessToken: jest.fn().mockResolvedValue('token'),
  } as unknown as BlizzardAuthService;
  const quests = {
    clearCache: jest.fn().mockResolvedValue(undefined),
  } as unknown as DungeonQuestsService;
  const adapterHost = {
    httpAdapter: http ? {} : undefined,
  } as unknown as HttpAdapterHost;
  const registry = {
    isActive: jest.fn((slug: string) => slug === 'blizzard' && blizzardOn()),
  } as unknown as PluginRegistryService;
  return new ForeverQuestImportService(
    db,
    settings,
    auth,
    quests,
    adapterHost,
    registry,
  );
}

beforeEach(() => {
  store.clear();
  jest.clearAllMocks();
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
});

afterEach(() => {
  jest.useRealTimers();
  runSpy?.mockRestore();
  runSpy = undefined;
});

describe('isLiveRunningMarker / isDeadRunningMarker', () => {
  const stale = FOREVER_QUEST_IMPORT_STALE_RUNNING_MS;

  it('a running marker younger than the cut-off is live', () => {
    expect(isLiveRunningMarker(runningReport(stale - 1), NOW)).toBe(true);
    expect(isDeadRunningMarker(runningReport(stale - 1), false, NOW)).toBe(
      false,
    );
  });

  it('a running marker at or past the cut-off is dead unless this process is busy', () => {
    expect(isLiveRunningMarker(runningReport(stale), NOW)).toBe(false);
    expect(isDeadRunningMarker(runningReport(stale), false, NOW)).toBe(true);
    expect(isDeadRunningMarker(runningReport(stale), true, NOW)).toBe(false);
  });

  it('a non-running or missing report is neither', () => {
    const done = { ...runningReport(0), status: 'succeeded' as const };
    expect(isLiveRunningMarker(done, NOW)).toBe(false);
    expect(isLiveRunningMarker(null, NOW)).toBe(false);
    expect(
      isLiveRunningMarker({ ...runningReport(0), startedAt: null }, NOW),
    ).toBe(false);
    expect(isDeadRunningMarker(done, false, NOW)).toBe(false);
  });
});

describe('ForeverQuestImportService — interrupted run recovery (M1)', () => {
  it('boot settles a stored running report (even a fresh one) as failed "interrupted"', async () => {
    storeReport(runningReport(1000));
    await build().onModuleInit();
    const settled = storedReport();
    expect(settled.status).toBe('failed');
    expect(settled.errors).toEqual([FOREVER_QUEST_IMPORT_INTERRUPTED_MESSAGE]);
    expect(settled.finishedAt).toBe(NOW.toISOString());
    expect(settled.runId).toBe('run-1');
  });

  it('a script context (no HTTP adapter) leaves the live running report untouched', async () => {
    const live = runningReport(1000);
    storeReport(live);
    await build({ http: false }).onModuleInit();
    expect(storedReport()).toEqual(live);
  });

  it('boot with blizzard off reads no report and leaves a running one untouched (ROK-2450)', async () => {
    const live = runningReport(1000);
    storeReport(live);
    await build({ blizzardActive: false }).onModuleInit();
    expect(settingsGet).not.toHaveBeenCalled();
    expect(storedReport()).toEqual(live);
  });

  it('boot leaves a finished report untouched', async () => {
    const done = { ...runningReport(1000), status: 'succeeded' as const };
    storeReport(done);
    await build().onModuleInit();
    expect(storedReport()).toEqual(done);
  });

  it('a status read settles a stale running marker, and a new run can start', async () => {
    storeReport(runningReport(FOREVER_QUEST_IMPORT_STALE_RUNNING_MS + 1));
    const service = build();
    const status = await service.getStatus();
    expect(status.status).toBe('failed');
    expect(status.errors).toEqual([FOREVER_QUEST_IMPORT_INTERRUPTED_MESSAGE]);
    expect(storedReport().status).toBe('failed');
    runSpy = jest.spyOn(QuestImportCrawl.prototype, 'run').mockResolvedValue();
    await expect(service.start()).resolves.toMatchObject({
      status: 'running',
    });
    await service.currentRun;
  });

  it('a status read keeps a live (younger) running marker as running', async () => {
    storeReport(runningReport(1000));
    expect((await build().getStatus()).status).toBe('running');
    expect(storedReport().status).toBe('running');
  });
});

describe('ForeverQuestImportService — settle on late activation (ROK-2450)', () => {
  it('boot while off settles nothing; ACTIVATED settles it and start() no longer 409s', async () => {
    storeReport(runningReport(1000));
    let active = false;
    const service = build({ blizzardActive: () => active });
    await service.onModuleInit();
    expect(storedReport().status).toBe('running');
    active = true;
    await service.onPluginActivated({ slug: 'discord' });
    expect(storedReport().status).toBe('running');
    await service.onPluginActivated({ slug: 'blizzard' });
    expect(storedReport().status).toBe('failed');
    expect(storedReport().errors).toEqual([
      FOREVER_QUEST_IMPORT_INTERRUPTED_MESSAGE,
    ]);
    runSpy = jest.spyOn(QuestImportCrawl.prototype, 'run').mockResolvedValue();
    await expect(service.start()).resolves.toMatchObject({
      status: 'running',
    });
    await service.currentRun;
  });

  // Codex P2: the registry emits ACTIVATED without awaiting this listener, so
  // a POST can arrive before it settled the marker. start() settles it itself.
  it('ACTIVATED fired but its handler not yet run → start() settles the dead marker, no 409', async () => {
    storeReport(runningReport(1000));
    const dead = storedReport().runId;
    runSpy = jest.spyOn(QuestImportCrawl.prototype, 'run').mockResolvedValue();
    const service = build();

    const started = await service.start();

    expect(started.status).toBe('running');
    expect(started.runId).not.toBe(dead);
    await service.currentRun;
  });

  it('a script context (no HTTP adapter) still refuses a live running marker', async () => {
    storeReport(runningReport(1000));
    await expect(build({ http: false }).start()).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('INSTALLED settles a leftover running marker too', async () => {
    storeReport(runningReport(1000));
    await build().onPluginInstalled({ slug: 'blizzard' });
    expect(storedReport().status).toBe('failed');
  });

  it('ACTIVATED during a run in this process leaves its running report alone', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    runSpy = jest
      .spyOn(QuestImportCrawl.prototype, 'run')
      .mockImplementation(() => gate);
    const service = build();
    const live = await service.start();
    await service.onPluginActivated({ slug: 'blizzard' });
    expect(storedReport()).toEqual(live);
    release();
    await service.currentRun;
  });
});

describe('ForeverQuestImportService — kill switch mid-run (m3)', () => {
  it('ends failed with the off message and sends no Sentry event', async () => {
    runSpy = jest
      .spyOn(QuestImportCrawl.prototype, 'run')
      .mockImplementation(async function (this: QuestImportCrawl) {
        this.report.counts.upserted = 2;
        await Promise.resolve();
        throw new QuestImportAbort(FOREVER_QUEST_IMPORT_OFF_MESSAGE);
      });
    const service = build();
    await service.start();
    await service.currentRun;
    const report = await service.getStatus();
    expect(report.status).toBe('failed');
    expect(report.errors).toEqual([FOREVER_QUEST_IMPORT_OFF_MESSAGE]);
    expect(report.counts.upserted).toBe(2);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});
