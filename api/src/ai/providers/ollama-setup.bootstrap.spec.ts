import { Test } from '@nestjs/testing';
import { OllamaSetupService } from './ollama-setup.service';
import { OllamaDockerService } from './ollama-docker.service';
import { OllamaModelService } from './ollama-model.service';
import { OllamaNativeService } from './ollama-native.service';
import { SettingsService } from '../../settings/settings.service';
import { PluginRegistryService } from '../../plugins/plugin-host/plugin-registry.service';
import { AI_SETTING_KEYS } from '../llm.constants';
import { AI_MANIFEST } from '../ai-manifest';

/** ROK-2354: Ollama auto-recovery runs at bootstrap and only while AI is on. */
describe('OllamaSetupService — bootstrap auto-recovery plugin gate', () => {
  let service: OllamaSetupService;
  let isActive: jest.Mock;
  let mockSettings: Record<'get' | 'set' | 'delete', jest.Mock>;
  let mockNative: Record<
    | 'isAllinoneMode'
    | 'isBinaryInstalled'
    | 'getServiceStatus'
    | 'writeSupervisorConfig'
    | 'startService',
    jest.Mock
  >;

  beforeEach(async () => {
    isActive = jest.fn().mockReturnValue(true);
    mockSettings = {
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
    mockNative = {
      isAllinoneMode: jest.fn().mockReturnValue(true),
      isBinaryInstalled: jest.fn().mockReturnValue(true),
      getServiceStatus: jest.fn().mockResolvedValue('stopped'),
      writeSupervisorConfig: jest.fn(),
      startService: jest.fn().mockResolvedValue(undefined),
    };
    const module = await Test.createTestingModule({
      providers: [
        OllamaSetupService,
        { provide: SettingsService, useValue: mockSettings },
        { provide: OllamaDockerService, useValue: {} },
        { provide: OllamaModelService, useValue: {} },
        { provide: OllamaNativeService, useValue: mockNative },
        { provide: PluginRegistryService, useValue: { isActive } },
      ],
    }).compile();
    service = module.get(OllamaSetupService);
  });

  it('does not recover Ollama while the AI plugin is off', async () => {
    isActive.mockReturnValue(false);
    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
    await new Promise((r) => setImmediate(r));
    expect(mockNative.startService).not.toHaveBeenCalled();
    expect(mockSettings.get).not.toHaveBeenCalled();
    expect(isActive).toHaveBeenCalledWith(AI_MANIFEST.id);
  });

  it('restarts a stopped Ollama service while the AI plugin is on', async () => {
    await service.onApplicationBootstrap();
    await new Promise((r) => setImmediate(r));
    expect(mockNative.writeSupervisorConfig).toHaveBeenCalledTimes(1);
    expect(mockNative.startService).toHaveBeenCalledTimes(1);
  });

  it('never throws at boot when recovery itself fails', async () => {
    mockNative.getServiceStatus.mockRejectedValue(new Error('boom'));
    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('no longer runs recovery from onModuleInit (cache not loaded yet)', () => {
    expect('onModuleInit' in service).toBe(false);
  });
});
