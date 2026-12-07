/**
 * The WoW plugin's per-game-slug adapters. Each is tied to the plugin
 * (`ownerPluginId`) so it is suspended while `blizzard` is inactive, at boot
 * too, and resumed on activate (ROK-2333 CHARACTER_SYNC; ROK-2422 content +
 * identity). Readers that already checked `isActive` behave the same.
 */
import { EXTENSION_POINTS } from '../plugin-host/extension-points';
import type { PluginRegistryService } from '../plugin-host/plugin-registry.service';
import { WOW_COMMON_MANIFEST } from './manifest';

interface SlugAdapter {
  readonly gameSlugs: readonly string[];
}

export interface WowSlugAdapters {
  characterSync: SlugAdapter;
  content: SlugAdapter;
  identity: SlugAdapter;
}

export function registerOwnedSlugAdapters(
  registry: Pick<PluginRegistryService, 'registerAdapter'>,
  adapters: WowSlugAdapters,
): void {
  const owned = { ownerPluginId: WOW_COMMON_MANIFEST.id };
  // ROK-2333: the invite resolve reads CHARACTER_SYNC's presence as "the
  // character import is on", so it must be absent while the plugin is off.
  for (const slug of adapters.characterSync.gameSlugs)
    registry.registerAdapter(
      EXTENSION_POINTS.CHARACTER_SYNC,
      slug,
      adapters.characterSync,
      owned,
    );
  for (const slug of adapters.content.gameSlugs)
    registry.registerAdapter(
      EXTENSION_POINTS.CONTENT_PROVIDER,
      slug,
      adapters.content,
      owned,
    );
  for (const slug of adapters.identity.gameSlugs)
    registry.registerAdapter(
      EXTENSION_POINTS.CHARACTER_IDENTITY,
      slug,
      adapters.identity,
      owned,
    );
}
