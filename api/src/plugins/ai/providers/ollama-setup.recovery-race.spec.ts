import { OllamaSetupService } from './ollama-setup.service';
import type { OllamaDockerService } from './ollama-docker.service';
import type { OllamaModelService } from './ollama-model.service';
import type { OllamaNativeService } from './ollama-native.service';
import type { SettingsService } from '../../../settings/settings.service';
import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { AI_SETTING_KEYS } from '../llm.constants';
import { AI_MANIFEST } from '../ai-manifest';

/** An in-memory settings store of an allinone whose Ollama setup finished. */
function readyStore(): SettingsService {
  const store = new Map<string, string>([
    [AI_SETTING_KEYS.PROVIDER, 'ollama'],
    [AI_SETTING_KEYS.OLLAMA_SETUP_STEP, 'ready'],
  ]);
  return {
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    set: jest.fn((key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    }),
    delete: jest.fn((key: string) => {
      store.delete(key);
      return Promise.resolve();
    }),
  } as unknown as SettingsService;
}

/** A rebuilt allinone container: the Ollama binary is gone. */
function missingBinary() {
  return {
    isAllinoneMode: jest.fn().mockReturnValue(true),
    isBinaryInstalled: jest.fn().mockReturnValue(false),
    getServiceStatus: jest.fn().mockResolvedValue('stopped'),
    // The download never finishes during the test: the install stays in flight.
    install: jest.fn(() => new Promise<void>(() => undefined)),
    writeSupervisorConfig: jest.fn(),
    startService: jest.fn().mockResolvedValue(undefined),
    getOllamaUrl: jest.fn().mockReturnValue('http://localhost:11434'),
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
}

/**
 * ROK-2399 (backlog, ROK-2354 follow-up): boot recovery and an AI-plugin
 * activation milliseconds apart must start ONE Ollama install, not two.
 */
describe('OllamaSetupService — concurrent auto-recovery', () => {
  let native: ReturnType<typeof missingBinary>;
  let service: OllamaSetupService;

  beforeEach(() => {
    native = missingBinary();
    service = new OllamaSetupService(
      readyStore(),
      {} as OllamaDockerService,
      {} as OllamaModelService,
      native as unknown as OllamaNativeService,
      {
        isActive: jest.fn().mockReturnValue(true),
      } as unknown as PluginRegistryService,
    );
  });

  it('two triggers at the same time start one install', async () => {
    await Promise.all([
      service.onApplicationBootstrap(),
      service.onPluginActivated({ slug: AI_MANIFEST.id }),
    ]);
    await flush();
    expect(native.install).toHaveBeenCalledTimes(1);
  });

  it('a trigger after recovery started the install does not start another', async () => {
    await service.onApplicationBootstrap();
    await service.onPluginActivated({ slug: AI_MANIFEST.id });
    await flush();
    expect(native.install).toHaveBeenCalledTimes(1);
  });
});
