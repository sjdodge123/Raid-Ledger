/**
 * ROK-2450 (Codex P2): the registry emits ACTIVATED without awaiting its
 * listeners, so a prefix consumer can run while the stored-prefix load is
 * still in flight. It must await that same load, not read the default.
 */
import type { EventEmitter2 } from '@nestjs/event-emitter';
import type { SettingsService } from '../../settings/settings.service';
import type { PluginRegistryService } from '../plugin-host/plugin-registry.service';
import type { BlizzardService } from './blizzard.service';
import { ForeverConfigService } from './forever-config.service';
import {
  FOREVER_DEFAULT_PREFIX,
  foreverNamespacePrefixReady,
  getForeverNamespacePrefix,
  setForeverNamespacePrefix,
} from './forever-namespace.resolver';

function build(get: jest.Mock): ForeverConfigService {
  const settings = { get } as unknown as SettingsService;
  const registry = {
    isActive: jest.fn().mockReturnValue(true),
  } as unknown as PluginRegistryService;
  return new ForeverConfigService(
    settings,
    {} as BlizzardService,
    { emit: jest.fn() } as unknown as EventEmitter2,
    registry,
  );
}

afterEach(() => setForeverNamespacePrefix(null));

describe('ForeverConfigService — prefix load after activation (ROK-2450)', () => {
  it('a consumer during the in-flight load gets the loaded prefix', async () => {
    let resolveGet: (v: string) => void = () => undefined;
    const get = jest.fn(() => new Promise<string>((r) => (resolveGet = r)));
    const service = build(get);

    void service.onPluginActivated({ slug: 'blizzard' }); // emit() drops it
    const consumer = foreverNamespacePrefixReady().then(() =>
      getForeverNamespacePrefix(),
    );
    resolveGet('static-ptr');

    expect(await consumer).toBe('static-ptr');
  });

  it('a second activation mid-load shares the one read', async () => {
    let resolveGet: (v: string) => void = () => undefined;
    const get = jest.fn(() => new Promise<string>((r) => (resolveGet = r)));
    const service = build(get);

    const first = service.onPluginActivated({ slug: 'blizzard' });
    const second = service.onPluginActivated({ slug: 'blizzard' });
    resolveGet('static-ptr');
    await Promise.all([first, second]);

    expect(get).toHaveBeenCalledTimes(1);
  });

  it('no load in flight → ready at once with the default', async () => {
    await foreverNamespacePrefixReady();
    expect(getForeverNamespacePrefix()).toBe(FOREVER_DEFAULT_PREFIX);
  });
});
