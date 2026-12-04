import { Test } from '@nestjs/testing';
import { OllamaSetupService } from './ollama-setup.service';
import { OllamaDockerService } from './ollama-docker.service';
import { OllamaModelService } from './ollama-model.service';
import { OllamaNativeService } from './ollama-native.service';
import { SettingsService } from '../../settings/settings.service';
import { PluginRegistryService } from '../../plugins/plugin-host/plugin-registry.service';
import { AI_DEFAULTS, AI_SETTING_KEYS } from '../llm.constants';

jest.mock('./ollama.helpers', () => ({
  fetchOllama: jest.fn(),
}));

import { fetchOllama } from './ollama.helpers';

const mockFetchOllama = fetchOllama as jest.Mock;

describe('Regression: ROK-840', () => {
  describe('OllamaSetupService', () => {
    let service: OllamaSetupService;
    let mockSettings: Record<'delete' | 'get' | 'set', jest.Mock>;
    let mockDocker: Record<
      | 'getApiNetwork'
      | 'getContainerStatus'
      | 'getContainerUrl'
      | 'isDockerAvailable'
      | 'startContainer'
      | 'stopContainer',
      jest.Mock
    >;
    let mockModelService: Record<'pullModel', jest.Mock>;
    let mockNative: Record<string, jest.Mock>;

    beforeEach(async () => {
      mockSettings = {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      mockDocker = {
        isDockerAvailable: jest.fn().mockResolvedValue(true),
        getContainerStatus: jest.fn().mockResolvedValue('not-found'),
        startContainer: jest.fn().mockResolvedValue(undefined),
        stopContainer: jest.fn().mockResolvedValue(undefined),
        getApiNetwork: jest.fn().mockResolvedValue(null),
        getContainerUrl: jest.fn().mockReturnValue(AI_DEFAULTS.ollamaUrl),
      };
      mockModelService = {
        pullModel: jest.fn().mockResolvedValue(undefined),
      };
      mockNative = {
        isAllinoneMode: jest.fn().mockReturnValue(false),
        getServiceStatus: jest.fn().mockResolvedValue('not-found'),
        install: jest.fn().mockResolvedValue(undefined),
        writeSupervisorConfig: jest.fn(),
        startService: jest.fn().mockResolvedValue(undefined),
        isBinaryInstalled: jest.fn().mockReturnValue(false),
        getOllamaUrl: jest.fn().mockReturnValue('http://localhost:11434'),
      };
      // Default: health check succeeds immediately
      mockFetchOllama.mockResolvedValue({ models: [] });

      const module = await Test.createTestingModule({
        providers: [
          OllamaSetupService,
          { provide: SettingsService, useValue: mockSettings },
          { provide: OllamaDockerService, useValue: mockDocker },
          { provide: OllamaModelService, useValue: mockModelService },
          { provide: OllamaNativeService, useValue: mockNative },
          {
            provide: PluginRegistryService,
            useValue: { isActive: jest.fn().mockReturnValue(true) },
          },
        ],
      }).compile();

      service = module.get(OllamaSetupService);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    describe('getSetupState', () => {
      it('should return idle state when no setup step in DB', async () => {
        mockSettings.get.mockResolvedValue(null);

        const state = await service.getSetupState();

        expect(state).toMatchObject({
          running: false,
          step: '',
          error: undefined,
        });
      });

      it('should return persisted step from DB', async () => {
        mockSettings.get.mockImplementation((key: string) => {
          if (key === AI_SETTING_KEYS.OLLAMA_SETUP_STEP) return 'pulling_model';
          return null;
        });

        const state = await service.getSetupState();

        expect(state).toMatchObject({
          running: true,
          step: 'pulling_model',
        });
      });

      it('should return error state from DB', async () => {
        mockSettings.get.mockImplementation((key: string) => {
          if (key === AI_SETTING_KEYS.OLLAMA_SETUP_STEP) return 'error';
          if (key === AI_SETTING_KEYS.OLLAMA_SETUP_ERROR)
            return 'Model pull failed';
          return null;
        });

        const state = await service.getSetupState();

        expect(state).toMatchObject({
          running: false,
          step: 'error',
          error: 'Model pull failed',
        });
      });

      it('should treat ready as not running', async () => {
        mockSettings.get.mockImplementation((key: string) => {
          if (key === AI_SETTING_KEYS.OLLAMA_SETUP_STEP) return 'ready';
          return null;
        });

        const state = await service.getSetupState();

        expect(state.running).toBe(false);
        expect(state.step).toBe('ready');
      });
    });

    describe('startSetup', () => {
      it('should return error when Docker is unavailable', async () => {
        mockDocker.isDockerAvailable.mockResolvedValue(false);

        const result = await service.startSetup();

        expect(result).toMatchObject({
          step: 'error',
          success: false,
        });
      });

      it('should persist starting step to settings on success', async () => {
        const result = await service.startSetup();

        expect(result).toMatchObject({
          step: 'starting',
          success: true,
        });
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_STEP,
          'pulling_image',
        );
      });

      it('should clear previous error on new setup start', async () => {
        await service.startSetup();

        expect(mockSettings.delete).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_ERROR,
        );
      });

      it('should return in-progress when setup already running', async () => {
        mockSettings.get.mockImplementation((key: string) => {
          if (key === AI_SETTING_KEYS.OLLAMA_SETUP_STEP) return 'pulling_model';
          return null;
        });
        mockDocker.getContainerStatus.mockResolvedValue('running');

        const result = await service.startSetup();

        expect(result).toMatchObject({
          step: 'starting',
          message: expect.stringContaining('already'),
          success: true,
        });
      });
    });

    describe('runSetup', () => {
      it('should persist URL, model, and provider on completion', async () => {
        mockDocker.getContainerStatus.mockResolvedValue('running');
        mockDocker.getContainerUrl.mockReturnValue(
          'http://raid-ledger-ollama:11434',
        );

        await service.runSetup();

        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_URL,
          'http://raid-ledger-ollama:11434',
        );
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.MODEL,
          AI_DEFAULTS.model,
        );
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.PROVIDER,
          'ollama',
        );
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_STEP,
          'ready',
        );
      });

      it('should persist error state when model pull fails', async () => {
        mockDocker.getContainerStatus.mockResolvedValue('running');
        mockModelService.pullModel.mockRejectedValue(
          new Error('Network timeout'),
        );

        await service.runSetup();

        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_STEP,
          'error',
        );
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_ERROR,
          'Network timeout',
        );
      });

      it('should start container when not running', async () => {
        mockDocker.getContainerStatus.mockResolvedValue('not-found');

        await service.runSetup();

        expect(mockDocker.startContainer).toHaveBeenCalled();
      });

      it('should skip starting container when already running', async () => {
        mockDocker.getContainerStatus.mockResolvedValue('running');

        await service.runSetup();

        expect(mockDocker.startContainer).not.toHaveBeenCalled();
      });

      it('should use container URL for health check, not provider settings', async () => {
        mockDocker.getContainerStatus.mockResolvedValue('not-found');
        mockDocker.getApiNetwork.mockResolvedValue('my-network');
        mockDocker.getContainerUrl.mockReturnValue(
          'http://raid-ledger-ollama:11434',
        );

        await service.runSetup();

        expect(mockFetchOllama).toHaveBeenCalledWith(
          'http://raid-ledger-ollama:11434',
          '/api/tags',
          expect.objectContaining({ timeoutMs: 3_000 }),
        );
      });

      it('should abort and persist error when health check times out', async () => {
        jest.useFakeTimers();
        mockDocker.getContainerStatus.mockResolvedValue('not-found');
        mockFetchOllama.mockRejectedValue(new Error('ECONNREFUSED'));

        const setupPromise = service.runSetup();
        for (let i = 0; i < 30; i++) {
          await jest.advanceTimersByTimeAsync(2000);
        }
        await setupPromise;

        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_STEP,
          'error',
        );
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_ERROR,
          'Health check timed out',
        );
        expect(mockModelService.pullModel).not.toHaveBeenCalled();
        jest.useRealTimers();
      });
    });
  });
});

describe('ROK-882: Native Ollama Install', () => {
  describe('OllamaSetupService — native path', () => {
    let service: OllamaSetupService;
    let mockSettings: Record<string, jest.Mock>;
    let mockDocker: Record<string, jest.Mock>;
    let mockModelService: Record<string, jest.Mock>;
    let mockNative: Record<
      | 'getOllamaUrl'
      | 'getServiceStatus'
      | 'install'
      | 'isAllinoneMode'
      | 'isBinaryInstalled'
      | 'startService'
      | 'writeSupervisorConfig',
      jest.Mock
    >;

    beforeEach(async () => {
      mockSettings = {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      mockDocker = {
        isDockerAvailable: jest.fn().mockResolvedValue(false),
        getContainerStatus: jest.fn().mockResolvedValue('not-found'),
        startContainer: jest.fn().mockResolvedValue(undefined),
        stopContainer: jest.fn().mockResolvedValue(undefined),
        getApiNetwork: jest.fn().mockResolvedValue(null),
        getContainerUrl: jest.fn().mockReturnValue(AI_DEFAULTS.ollamaUrl),
      };
      mockModelService = {
        pullModel: jest.fn().mockResolvedValue(undefined),
      };
      mockNative = {
        isAllinoneMode: jest.fn().mockReturnValue(true),
        getServiceStatus: jest.fn().mockResolvedValue('not-found'),
        install: jest.fn().mockResolvedValue(undefined),
        writeSupervisorConfig: jest.fn(),
        startService: jest.fn().mockResolvedValue(undefined),
        isBinaryInstalled: jest.fn().mockReturnValue(false),
        getOllamaUrl: jest.fn().mockReturnValue('http://localhost:11434'),
      };
      mockFetchOllama.mockResolvedValue({ models: [] });

      const module = await Test.createTestingModule({
        providers: [
          OllamaSetupService,
          { provide: SettingsService, useValue: mockSettings },
          { provide: OllamaDockerService, useValue: mockDocker },
          { provide: OllamaModelService, useValue: mockModelService },
          { provide: OllamaNativeService, useValue: mockNative },
          {
            provide: PluginRegistryService,
            useValue: { isActive: jest.fn().mockReturnValue(true) },
          },
        ],
      }).compile();

      service = module.get(OllamaSetupService);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    describe('startSetup — AC1', () => {
      it('returns success when Docker unavailable but allinone mode', async () => {
        const result = await service.startSetup();

        expect(result).toMatchObject({
          step: 'starting',
          success: true,
        });
      });

      it('returns Docker error when not allinone and no Docker', async () => {
        mockNative.isAllinoneMode.mockReturnValue(false);

        const result = await service.startSetup();

        expect(result).toMatchObject({
          step: 'error',
          success: false,
        });
      });
    });

    describe('runSetup — native path', () => {
      it('AC2: installs binary when not already installed', async () => {
        mockNative.isBinaryInstalled.mockReturnValue(false);

        await service.runSetup();

        expect(mockNative.install).toHaveBeenCalled();
      });

      it('AC3: writes supervisor config', async () => {
        await service.runSetup();

        expect(mockNative.writeSupervisorConfig).toHaveBeenCalled();
      });

      it('AC4: starts service via supervisorctl', async () => {
        await service.runSetup();

        expect(mockNative.startService).toHaveBeenCalled();
      });

      it('AC5: polls health check at localhost:11434', async () => {
        await service.runSetup();

        expect(mockFetchOllama).toHaveBeenCalledWith(
          'http://localhost:11434',
          '/api/tags',
          expect.objectContaining({ timeoutMs: 3_000 }),
        );
      });

      it('AC6: pulls model after health check passes', async () => {
        await service.runSetup();

        expect(mockModelService.pullModel).toHaveBeenCalledWith(
          AI_DEFAULTS.model,
        );
      });

      it('AC7: persists URL, model, and provider settings', async () => {
        await service.runSetup();

        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_URL,
          'http://localhost:11434',
        );
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.MODEL,
          AI_DEFAULTS.model,
        );
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.PROVIDER,
          'ollama',
        );
      });

      it('sets step to ready on completion', async () => {
        await service.runSetup();

        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_STEP,
          'ready',
        );
      });

      it('AC12: persists error when install fails', async () => {
        mockNative.install.mockRejectedValue(
          new Error('Download failed: HTTP 500'),
        );

        await service.runSetup();

        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_STEP,
          'error',
        );
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_ERROR,
          'Download failed: HTTP 500',
        );
      });

      it('skips install when binary already present', async () => {
        mockNative.isBinaryInstalled.mockReturnValue(true);
        mockNative.getServiceStatus.mockResolvedValue('running');

        await service.runSetup();

        expect(mockNative.install).not.toHaveBeenCalled();
      });

      it('writes supervisor config and starts when binary exists but service not-found', async () => {
        mockNative.isBinaryInstalled.mockReturnValue(true);
        mockNative.getServiceStatus.mockResolvedValue('not-found');

        await service.runSetup();

        expect(mockNative.install).not.toHaveBeenCalled();
        expect(mockNative.writeSupervisorConfig).toHaveBeenCalled();
        expect(mockNative.startService).toHaveBeenCalled();
      });

      it('persists error when startService throws', async () => {
        mockNative.startService.mockRejectedValue(
          new Error('ERROR (abnormal termination)'),
        );

        await service.runSetup();

        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_STEP,
          'error',
        );
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_ERROR,
          'ERROR (abnormal termination)',
        );
      });

      it('first step in startSetup is downloading_binary (not pulling_image) in native mode', async () => {
        const result = await service.startSetup();

        expect(result.success).toBe(true);
        expect(mockSettings.set).toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_STEP,
          'downloading_binary',
        );
        expect(mockSettings.set).not.toHaveBeenCalledWith(
          AI_SETTING_KEYS.OLLAMA_SETUP_STEP,
          'pulling_image',
        );
      });
    });
  });
});

describe('ROK-882: Docker available but allinone mode — native path wins', () => {
  describe('OllamaSetupService — docker-available-but-allinone', () => {
    let service: OllamaSetupService;
    let mockSettings: Record<string, jest.Mock>;
    let mockDocker: Record<
      | 'getApiNetwork'
      | 'getContainerStatus'
      | 'getContainerUrl'
      | 'isDockerAvailable'
      | 'startContainer'
      | 'stopContainer',
      jest.Mock
    >;
    let mockModelService: Record<string, jest.Mock>;
    let mockNative: Record<string, jest.Mock>;

    beforeEach(async () => {
      mockSettings = {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      mockDocker = {
        isDockerAvailable: jest.fn().mockResolvedValue(true),
        getContainerStatus: jest.fn().mockResolvedValue('not-found'),
        startContainer: jest.fn().mockResolvedValue(undefined),
        stopContainer: jest.fn().mockResolvedValue(undefined),
        getApiNetwork: jest.fn().mockResolvedValue(null),
        getContainerUrl: jest.fn().mockReturnValue(AI_DEFAULTS.ollamaUrl),
      };
      mockModelService = {
        pullModel: jest.fn().mockResolvedValue(undefined),
      };
      mockNative = {
        isAllinoneMode: jest.fn().mockReturnValue(true),
        getServiceStatus: jest.fn().mockResolvedValue('not-found'),
        install: jest.fn().mockResolvedValue(undefined),
        writeSupervisorConfig: jest.fn(),
        startService: jest.fn().mockResolvedValue(undefined),
        isBinaryInstalled: jest.fn().mockReturnValue(false),
        getOllamaUrl: jest.fn().mockReturnValue('http://localhost:11434'),
      };
      mockFetchOllama.mockResolvedValue({ models: [] });

      const module = await Test.createTestingModule({
        providers: [
          OllamaSetupService,
          { provide: SettingsService, useValue: mockSettings },
          { provide: OllamaDockerService, useValue: mockDocker },
          { provide: OllamaModelService, useValue: mockModelService },
          { provide: OllamaNativeService, useValue: mockNative },
          {
            provide: PluginRegistryService,
            useValue: { isActive: jest.fn().mockReturnValue(true) },
          },
        ],
      }).compile();

      service = module.get(OllamaSetupService);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('uses native path when both Docker and allinone mode are active', async () => {
      await service.runSetup();

      expect(mockNative.startService).toHaveBeenCalled();
      expect(mockDocker.startContainer).not.toHaveBeenCalled();
    });

    it('persists localhost URL (not docker container URL) when allinone wins', async () => {
      mockDocker.getContainerUrl.mockReturnValue(
        'http://raid-ledger-ollama:11434',
      );

      await service.runSetup();

      expect(mockSettings.set).toHaveBeenCalledWith(
        AI_SETTING_KEYS.OLLAMA_URL,
        'http://localhost:11434',
      );
      expect(mockSettings.set).not.toHaveBeenCalledWith(
        AI_SETTING_KEYS.OLLAMA_URL,
        'http://raid-ledger-ollama:11434',
      );
    });

    it('does not call docker startContainer when allinone wins', async () => {
      await service.runSetup();

      expect(mockDocker.startContainer).not.toHaveBeenCalled();
    });
  });
});
