/**
 * ROK-2333 — the CHARACTER_SYNC registration names its owning plugin, so the
 * adapter store suspends it while `blizzard` is inactive, at boot as well as
 * on a runtime deactivate (store behaviour: plugin-adapter-store.spec.ts).
 */
import { EXTENSION_POINTS } from '../plugin-host/extension-points';
import { WOW_COMMON_MANIFEST } from './manifest';
import { WowCommonModule } from './wow-common.module';

const SLUGS = ['world-of-warcraft', 'world-of-warcraft-classic'];

function buildModule() {
  const registry = {
    registerAdapter: jest.fn<void, unknown[]>(),
    registerManifest: jest.fn(),
    ensureInstalled: jest.fn().mockResolvedValue(undefined),
  };
  const characterSyncAdapter = { gameSlugs: SLUGS };
  const contentProvider = { gameSlugs: SLUGS };
  const identityProvider = { gameSlugs: ['world-of-warcraft-forever'] };
  const args = [
    registry,
    { on: jest.fn(), removeListener: jest.fn() },
    characterSyncAdapter,
    contentProvider,
    {},
    {},
    {},
    identityProvider,
    { kind: 'wow_guild' },
    { register: jest.fn() },
    {},
    {},
    false,
  ] as unknown as ConstructorParameters<typeof WowCommonModule>;
  return {
    mod: new WowCommonModule(...args),
    registry,
    characterSyncAdapter,
    contentProvider,
    identityProvider,
  };
}

describe('WowCommonModule — CHARACTER_SYNC ownership (ROK-2333)', () => {
  it('registers every sync slug owned by the blizzard plugin', async () => {
    const { mod, registry, characterSyncAdapter } = buildModule();
    await mod.onModuleInit();
    const syncCalls = registry.registerAdapter.mock.calls.filter(
      (call: unknown[]) => call[0] === EXTENSION_POINTS.CHARACTER_SYNC,
    );
    expect(syncCalls).toEqual(
      SLUGS.map((slug) => [
        EXTENSION_POINTS.CHARACTER_SYNC,
        slug,
        characterSyncAdapter,
        { ownerPluginId: WOW_COMMON_MANIFEST.id },
      ]),
    );
    expect(WOW_COMMON_MANIFEST.id).toBe('blizzard');
  });
});

describe('WowCommonModule — content + identity ownership (ROK-2422)', () => {
  const owned = { ownerPluginId: WOW_COMMON_MANIFEST.id };
  const callsFor = (calls: unknown[][], point: string) =>
    calls.filter((call) => call[0] === point);

  it('registers every content-provider slug owned by the blizzard plugin', async () => {
    const { mod, registry, contentProvider } = buildModule();
    await mod.onModuleInit();
    expect(
      callsFor(
        registry.registerAdapter.mock.calls,
        EXTENSION_POINTS.CONTENT_PROVIDER,
      ),
    ).toEqual(
      SLUGS.map((slug) => [
        EXTENSION_POINTS.CONTENT_PROVIDER,
        slug,
        contentProvider,
        owned,
      ]),
    );
  });

  it('registers the Forever identity provider owned by the blizzard plugin', async () => {
    const { mod, registry, identityProvider } = buildModule();
    await mod.onModuleInit();
    expect(
      callsFor(
        registry.registerAdapter.mock.calls,
        EXTENSION_POINTS.CHARACTER_IDENTITY,
      ),
    ).toEqual([
      [
        EXTENSION_POINTS.CHARACTER_IDENTITY,
        'world-of-warcraft-forever',
        identityProvider,
        owned,
      ],
    ]);
  });
});
