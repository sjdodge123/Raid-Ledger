import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { WowForeverConfigSchema } from '@raid-ledger/contract';
import type {
  BlizzardCapabilitiesDto,
  WowForeverConfigDto,
  WowForeverConfigResponseDto,
} from '@raid-ledger/contract';
import { bestEffortInit } from '../../common/lifecycle.util';
import { SettingsService } from '../../settings/settings.service';
import { PLUGIN_EVENTS } from '../plugin-host/plugin-manifest.interface';
import { PluginRegistryService } from '../plugin-host/plugin-registry.service';
import { BlizzardService } from './blizzard.service';
import {
  FOREVER_DEFAULT_PREFIX,
  FOREVER_NAMESPACE_ALIAS,
  getForeverNamespacePrefix,
  loadForeverNamespacePrefixOnce,
  setForeverNamespacePrefix,
} from './forever-namespace.resolver';
import {
  WOW_FOREVER_ARMORY_IMPORT_KEY,
  WOW_FOREVER_CONFIG_UPDATED,
  WOW_FOREVER_NAMESPACE_PREFIX_KEY,
  WOW_FOREVER_QUEST_IMPORT_KEY,
  type WowForeverConfigUpdatedPayload,
} from './forever.settings';
import { isForeverQuestImportEnabled } from './forever-quest-import/forever-quest-import-switch';
import {
  isWowheadResolverEnabled,
  setWowheadResolverEnabled,
} from './wowhead-item/wowhead-resolver.settings';
import { isForeverArmoryImportEnabled } from './forever-armory-switch';
import { WOW_COMMON_MANIFEST } from './manifest';

/** The default prefix or the stored alias: both persist as an absent key. */
function isDefaultPrefix(prefix: string): boolean {
  return (
    prefix === FOREVER_DEFAULT_PREFIX || prefix === FOREVER_NAMESPACE_ALIAS
  );
}

/**
 * Admin-controlled WoW: Forever runtime config (ROK-1717): the Blizzard
 * namespace prefix (resolved at the call edge) and the Armory-import flag.
 * Only an admin changes these — nothing automatic writes them (D7).
 */
@Injectable()
export class ForeverConfigService implements OnModuleInit {
  private readonly logger = new Logger(ForeverConfigService.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly blizzard: BlizzardService,
    private readonly events: EventEmitter2,
    private readonly registry: PluginRegistryService,
  ) {}

  /**
   * Load the stored prefix into the resolver; a failure keeps the default.
   * Blizzard off: no read at boot — activation loads it instead (ROK-2450).
   */
  async onModuleInit(): Promise<void> {
    if (!this.registry.isActive(WOW_COMMON_MANIFEST.id)) return;
    await this.loadPrefix();
  }

  /**
   * Blizzard turned on after boot: load the prefix the boot hook skipped. The
   * registry refreshes its cache before it emits, so the check is true on a
   * real activation and false if Blizzard went off again meanwhile.
   */
  @OnEvent(PLUGIN_EVENTS.ACTIVATED)
  async onPluginActivated({ slug }: { slug: string }): Promise<void> {
    if (slug !== WOW_COMMON_MANIFEST.id) return;
    if (!this.registry.isActive(WOW_COMMON_MANIFEST.id)) return;
    await this.loadPrefix();
  }

  /** `install()` inserts the row already active and emits only INSTALLED. */
  @OnEvent(PLUGIN_EVENTS.INSTALLED)
  async onPluginInstalled(payload: { slug: string }): Promise<void> {
    await this.onPluginActivated(payload);
  }

  /** One shared in-flight load the prefix consumers await (ROK-2450 P2). */
  private loadPrefix(): Promise<void> {
    return loadForeverNamespacePrefixOnce(() =>
      bestEffortInit(
        'ForeverConfigService: load prefix',
        this.logger,
        async () => {
          const stored = await this.settings.get(
            WOW_FOREVER_NAMESPACE_PREFIX_KEY,
          );
          setForeverNamespacePrefix(stored);
        },
      ),
    );
  }

  /** Current config as the admin form shows it. */
  async getConfig(): Promise<WowForeverConfigResponseDto> {
    const stored = await this.settings.get(WOW_FOREVER_NAMESPACE_PREFIX_KEY);
    const namespacePrefix = stored || FOREVER_DEFAULT_PREFIX;
    return {
      namespacePrefix,
      namespacePrefixIsDefault: namespacePrefix === FOREVER_DEFAULT_PREFIX,
      armoryImportEnabled: await this.isArmoryImportEnabled(),
      wowheadResolverEnabled: await isWowheadResolverEnabled(this.settings),
      questImportEnabled: await isForeverQuestImportEnabled(this.settings),
    };
  }

  /**
   * Validate + persist the config, then announce it. The default prefix and an
   * enabled Armory flag are stored as an absent key; a disabled flag as 'false'
   * (ROK-1722). Saving the `classicforever` alias also reads as "reset to the
   * `forever` default" (ROK-2102).
   * @throws BadRequestException when the body fails the contract schema.
   */
  async updateConfig(
    dto: WowForeverConfigDto,
  ): Promise<WowForeverConfigResponseDto> {
    const parsed = WowForeverConfigSchema.safeParse(dto);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message));
    }
    const { namespacePrefix } = parsed.data;
    await this.writeConfig(parsed.data);
    const payload: WowForeverConfigUpdatedPayload = { namespacePrefix };
    this.events.emit(WOW_FOREVER_CONFIG_UPDATED, payload);
    return this.getConfig();
  }

  /**
   * Point the resolver at the new prefix and drop realm state for old + new.
   * Inert while the Blizzard plugin is off (ROK-2426). Defence in depth: the
   * only emitter is the PluginActiveGuard-ed PUT, so this never skips today.
   */
  @OnEvent(WOW_FOREVER_CONFIG_UPDATED)
  handleConfigUpdated(payload: WowForeverConfigUpdatedPayload): void {
    if (!this.registry.isActive(WOW_COMMON_MANIFEST.id)) return;
    try {
      const previous = getForeverNamespacePrefix();
      setForeverNamespacePrefix(payload.namespacePrefix);
      this.blizzard.purgeNamespace(previous);
      this.blizzard.purgeNamespace(getForeverNamespacePrefix());
      this.logger.log(
        `Forever namespace prefix: ${previous} -> ${getForeverNamespacePrefix()}`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Forever config update not applied: ${msg}`);
    }
  }

  /** Public capability flags the Add Character flow reads. */
  async getCapabilities(): Promise<BlizzardCapabilitiesDto> {
    return {
      armoryImport: { wow_forever: await this.isArmoryImportEnabled() },
    };
  }

  /** ROK-1722: on by default — absent (or legacy 'true') = on, 'false' = off. */
  async isArmoryImportEnabled(): Promise<boolean> {
    return isForeverArmoryImportEnabled(this.settings);
  }

  /** Persist each setting; an omitted optional switch stays unchanged. */
  private async writeConfig(dto: WowForeverConfigDto): Promise<void> {
    await this.writeOrDelete(
      WOW_FOREVER_NAMESPACE_PREFIX_KEY,
      isDefaultPrefix(dto.namespacePrefix) ? null : dto.namespacePrefix,
    );
    await this.writeOrDelete(
      WOW_FOREVER_ARMORY_IMPORT_KEY,
      dto.armoryImportEnabled ? null : 'false',
    );
    if (dto.wowheadResolverEnabled !== undefined) {
      await setWowheadResolverEnabled(
        this.settings,
        dto.wowheadResolverEnabled,
      );
    }
    // ROK-2143: the save event after this also drops the Quest Prep quest cache.
    if (dto.questImportEnabled !== undefined) {
      await this.writeOrDelete(
        WOW_FOREVER_QUEST_IMPORT_KEY,
        dto.questImportEnabled ? null : 'false',
      );
    }
  }

  private async writeOrDelete(
    key: typeof WOW_FOREVER_ARMORY_IMPORT_KEY,
    value: string | null,
  ): Promise<void> {
    if (value === null) await this.settings.delete(key);
    else await this.settings.set(key, value);
  }
}
