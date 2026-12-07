import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { OllamaSetupService } from './ollama-setup.service';
import { OllamaDockerService } from './ollama-docker.service';
import { OllamaModelService } from './ollama-model.service';
import { OllamaNativeService } from './ollama-native.service';
import { SettingsService } from '../../../settings/settings.service';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { PLUGIN_EVENTS } from '../../plugin-host/plugin-manifest.interface';
import { AI_SETTING_KEYS } from '../llm.constants';
import { AI_MANIFEST } from '../ai-manifest';

/** Settings of an allinone deployment whose Ollama setup finished earlier. */
function readySettings(): Record<'get' | 'set' | 'delete', jest.Mock> {
  return {
    get: jest.fn((key: string) =>
      Promise.resolve(
        key === AI_SETTING_KEYS.PROVIDER
          ? 'ollama'
          : key === AI_SETTING_KEYS.OLLAMA_SETUP_STEP
            ? 'ready'
            : null,
      ),
    ),
    set: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  };
}

function stoppedNative() {
  return {
    isAllinoneMode: jest.fn().mockReturnValue(true),
    isBinaryInstalled: jest.fn().mockReturnValue(true),
    getServiceStatus: jest.fn().mockResolvedValue('stopped'),
    writeSupervisorConfig: jest.fn(),
    startService: jest.fn().mockResolvedValue(undefined),
  };
}

/**
 * ROK-2354 (Codex P2): the AI plugin is OFF at boot (so bootstrap skips
 * recovery) and turned on later through the real event bus.
 */
describe('OllamaSetupService — recovery on AI plugin activation', () => {
  let app: TestingModule;
  let events: EventEmitter2;
  let settings: ReturnType<typeof readySettings>;
  let native: ReturnType<typeof stoppedNative>;
  let isActive: jest.Mock;

  beforeEach(async () => {
    isActive = jest.fn().mockReturnValue(false);
    settings = readySettings();
    native = stoppedNative();
    app = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        OllamaSetupService,
        { provide: SettingsService, useValue: settings },
        { provide: OllamaDockerService, useValue: {} },
        { provide: OllamaModelService, useValue: {} },
        { provide: OllamaNativeService, useValue: native },
        {
          provide: PluginRegistryService,
          useValue: { isActive },
        },
      ],
    }).compile();
    await app.init();
    events = app.get(EventEmitter2);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  it('boot skipped recovery because the plugin was off', () => {
    expect(native.startService).not.toHaveBeenCalled();
    expect(settings.get).not.toHaveBeenCalled();
  });

  // The registry refreshes its active cache before it emits ACTIVATED.
  it('restarts the stopped Ollama service when the AI plugin is activated', async () => {
    isActive.mockReturnValue(true);
    await events.emitAsync(PLUGIN_EVENTS.ACTIVATED, { slug: AI_MANIFEST.id });
    await new Promise((r) => setImmediate(r));
    expect(native.writeSupervisorConfig).toHaveBeenCalledTimes(1);
    expect(native.startService).toHaveBeenCalledTimes(1);
  });

  it('also recovers on a runtime install (install emits only INSTALLED)', async () => {
    isActive.mockReturnValue(true);
    await events.emitAsync(PLUGIN_EVENTS.INSTALLED, { slug: AI_MANIFEST.id });
    await new Promise((r) => setImmediate(r));
    expect(native.startService).toHaveBeenCalledTimes(1);
  });

  it('ROK-2399: does nothing when AI is already off again by the time ACTIVATED lands', async () => {
    await events.emitAsync(PLUGIN_EVENTS.ACTIVATED, { slug: AI_MANIFEST.id });
    await new Promise((r) => setImmediate(r));
    expect(isActive).toHaveBeenCalledWith(AI_MANIFEST.id);
    expect(settings.get).not.toHaveBeenCalled();
    expect(native.startService).not.toHaveBeenCalled();
  });

  it('ignores the activation of any other plugin', async () => {
    await events.emitAsync(PLUGIN_EVENTS.ACTIVATED, { slug: 'pelican' });
    await new Promise((r) => setImmediate(r));
    expect(settings.get).not.toHaveBeenCalled();
    expect(native.startService).not.toHaveBeenCalled();
  });

  it('logs and swallows a recovery failure instead of throwing', async () => {
    const logError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    isActive.mockReturnValue(true);
    native.getServiceStatus.mockRejectedValue(new Error('supervisor down'));
    await expect(
      events.emitAsync(PLUGIN_EVENTS.ACTIVATED, { slug: AI_MANIFEST.id }),
    ).resolves.toBeDefined();
    expect(native.startService).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining('OllamaAutoRecovery'),
      expect.anything(),
    );
  });
});
