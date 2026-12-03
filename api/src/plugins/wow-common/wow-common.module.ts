import { Inject, Logger, Module } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  runWowBootSeed,
  seedWowReferenceData,
  WOW_BOOT_SEED_ENABLED,
} from './wow-boot-seed';
import { bestEffortInit } from '../../common/lifecycle.util';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BlizzardService } from './blizzard.service';
import * as guildHub from './guilds/guild-hub.registration';
import { BlizzardAuthService } from './blizzard-auth.service';
import { BlizzardController } from './blizzard.controller';
import { ForeverConfigController } from './forever-config.controller';
import { ForeverConfigService } from './forever-config.service';
import { ForeverQuestImportController } from './forever-quest-import/forever-quest-import.controller';
import { ForeverQuestImportService } from './forever-quest-import/forever-quest-import.service';
import {
  FOREVER_QUEST_AUTO_IMPORT_KICKS,
  ForeverQuestAutoImportService,
} from './forever-quest-import/forever-quest-auto-import.service';
import * as foreverProbes from './forever-probes.registration';
import { ForeverRealmRulesetsController } from './forever-realm-rulesets.controller';
import { ForeverRealmRulesetsService } from './forever-realm-rulesets.service';
import { ForeverRulesetLookupService } from './forever-ruleset-lookup.service';
import { BlizzardCharacterSyncAdapter } from './blizzard-character-sync.adapter';
import { BlizzardContentProvider } from './blizzard-content.provider';
import { WowCronRegistrar } from './wow-cron-registrar';
import { ClassicActivityAttributionService } from './classic-activity-attribution.service';
import { WowForeverIdentityProvider } from './wow-forever-identity.provider';
import { DungeonQuestsController } from './dungeon-quests.controller';
import { DungeonQuestsService } from './dungeon-quests.service';
import { DungeonQuestSeeder } from './dungeon-quest-seeder';
import { BossEncountersController } from './boss-encounters.controller';
import { BossEncountersService } from './boss-encounters.service';
import { BossEncounterSeeder } from './boss-encounter-seeder';
import { BossDataRefreshService } from './boss-data-refresh.service';
import { QuestProgressController } from './quest-progress.controller';
import { QuestProgressService } from './quest-progress.service';
import { QuestProgressReadService } from './quest-progress-read.service';
import { EventQuestReadinessController } from './event-quest-readiness.controller';
import { EventQuestReadinessService } from './event-quest-readiness.service';
import { DungeonPlanService } from './guilds/dungeon-plan/dungeon-plan.service';
import { SuggestedGroupsModule } from './guilds/suggested-groups/suggested-groups.module';
import { EventRaidReadinessController } from './event-raid-readiness.controller';
import { EventRaidReadinessService } from './event-raid-readiness.service';
import { SettingsModule } from '../../settings/settings.module';
import { CronJobModule } from '../../cron-jobs/cron-job.module';
import { CharactersModule } from '../../characters/characters.module';
import { PluginRegistryService } from '../plugin-host/plugin-registry.service';
import { EXTENSION_POINTS } from '../plugin-host/extension-points';
import { PLUGIN_EVENTS } from '../plugin-host/plugin-manifest.interface';
import { WOW_COMMON_MANIFEST } from './manifest';
import * as addonImport from './addon-import/addon-import.registration';
import * as foreverAutoLink from './forever-auto-link/forever-auto-link.registration';
import * as rosterArmory from './forever-armory-snapshot/roster-armory.registration';
import { WowItemMetaService } from './wowhead-item/wow-item-meta.service';
import { WOWHEAD_RESOLVER_DEPS } from './wowhead-item/wow-item-meta.resolve';
import { ForeverDisplayEquipmentService } from './forever-display-equipment.service';
import { WowDisplayTooltipService } from './wow-display-tooltip.service';
import { ForeverDisplayTalentsService } from './forever-display-talents.service';
import { ForeverDisplayLockoutsService } from './forever-display-lockouts.service';
import { CharacterQuestsController } from './character-quests.controller';
import { CharacterQuestsService } from './character-quests.service';
import { CharacterInstalledAddonsController } from './character-installed-addons.controller';
import { CharacterInstalledAddonsService } from './character-installed-addons.service';
import { GuildsCoreModule } from '../../guilds/guilds-core.module';
import { WowHubKindAdapter } from './guilds/wow-hub-kind.adapter';
import { WowFactsModule } from './facts/wow-facts.module';
import { RosterInsightsCache } from './guilds/roster-insights/roster-insights.cache';
import { RosterInsightsService } from './guilds/roster-insights/roster-insights.service';
import { RecentDingsService } from './guilds/recent-dings/recent-dings.service';
import { CompanionHandlerRegistry } from '../../companion/ingest/companion-handler.registry';
import { CompanionIngestModule } from '../../companion/ingest/companion-ingest.module';
import { WowLedgerlinkHandler } from './companion/wow-ledgerlink.handler';
import { WowAddonErrorsHandler } from './companion/wow-addon-errors.handler';
import * as addonErrors from './companion/wow-addon-errors.registration';
import { InstanceCatalogueService } from './instance-catalogue/instance-catalogue.service';
import { LedgerlinkRulesetNoticeService } from './companion/ledgerlink-ruleset-notice.service';
import { NotificationModule } from '../../notifications/notification.module';
import { WowGgCardRegistration } from './gg/wow-gg.registration';
import * as wowLfg from './lfg/wow-lfg.registration';

@Module({
  imports: [
    SettingsModule,
    CharactersModule,
    GuildsCoreModule,
    CompanionIngestModule,
    // ROK-2100 B.2: the companion's RULESET_REQUIRED in-app notice.
    NotificationModule,
    // ROK-1910/1920: roster fact sources + WowFactsService.
    WowFactsModule,
    SuggestedGroupsModule,
    // ROK-2099 D7: the addon-error retention cron's tracked run.
    CronJobModule,
  ],
  controllers: [
    BlizzardController,
    ForeverConfigController,
    // ROK-1716 namespace probe + ROK-2129 DEMO_MODE Battle.net account probe.
    ...foreverProbes.CONTROLLERS,
    ForeverQuestImportController,
    ForeverRealmRulesetsController,
    DungeonQuestsController,
    BossEncountersController,
    QuestProgressController,
    EventQuestReadinessController,
    EventRaidReadinessController,
    ...addonImport.CONTROLLERS,
    CharacterQuestsController,
    // ROK-2147: owner/officer-only installed-addon list.
    CharacterInstalledAddonsController,
    // ROK-2099 S3: admin reads + export of uploaded addon errors.
    ...addonErrors.CONTROLLERS,
    ...guildHub.CONTROLLERS,
    // ROK-2352: `plugins/wow/lfg` (last-detail pre-fill, hand detail edit).
    ...wowLfg.CONTROLLERS,
  ],
  providers: [
    ClassicActivityAttributionService,
    InstanceCatalogueService,
    // ROK-2187: the WoW levels-dinged GG <year> card.
    WowGgCardRegistration,
    // ROK-2352: one LFG group per WoW dungeon/raid.
    ...wowLfg.PROVIDERS,
    BlizzardService,
    BlizzardAuthService,
    ForeverConfigService,
    ...foreverProbes.PROVIDERS,
    // ROK-2143: Forever quest import (admin POST); ROK-2162: also automatic
    // when the overlay is empty + weekly (registrar job).
    ForeverQuestImportService,
    ForeverQuestAutoImportService,
    // The integration TestApp overrides this to false (no surprise runs).
    { provide: FOREVER_QUEST_AUTO_IMPORT_KICKS, useValue: true },
    { provide: WOW_BOOT_SEED_ENABLED, useValue: true },
    ForeverRealmRulesetsService,
    ForeverRulesetLookupService,
    BlizzardCharacterSyncAdapter,
    BlizzardContentProvider,
    WowCronRegistrar,
    WowForeverIdentityProvider,
    DungeonQuestsService,
    DungeonQuestSeeder,
    BossEncountersService,
    BossEncounterSeeder,
    BossDataRefreshService,
    QuestProgressService,
    QuestProgressReadService,
    EventQuestReadinessService,
    DungeonPlanService,
    EventRaidReadinessService,
    ...addonImport.PROVIDERS,
    // ROK-2124: Forever Armory auto-link (import nudge + hourly job).
    ...foreverAutoLink.PROVIDERS,
    // ROK-2133: roster Armory pass (hourly job + Sync now follow-up).
    ...rosterArmory.PROVIDERS,
    WowItemMetaService,
    // Empty partial ⇒ real defaults; the integration TestApp overrides it.
    { provide: WOWHEAD_RESOLVER_DEPS, useValue: {} },
    ForeverDisplayEquipmentService,
    // ROK-2176: stored Wowhead tooltips on displayed gear (Armory + addon).
    WowDisplayTooltipService,
    ForeverDisplayTalentsService,
    ForeverDisplayLockoutsService,
    CharacterQuestsService,
    CharacterInstalledAddonsService,
    ...guildHub.PROVIDERS,
    WowHubKindAdapter,
    // ROK-1913: roster-insights endpoint + its import-invalidated cache.
    RosterInsightsCache,
    RosterInsightsService,
    // ROK-1919: Recent dings feed.
    RecentDingsService,
    // ROK-1964: the `wow-ledgerlink` companion contract handler.
    WowLedgerlinkHandler,
    LedgerlinkRulesetNoticeService,
    // ROK-2099: the `wow-addon-errors` companion contract handler.
    WowAddonErrorsHandler,
    // ROK-2099 D7 retention cron + S3 admin read service.
    ...addonErrors.PROVIDERS,
  ],
  exports: [
    InstanceCatalogueService,
    BlizzardService,
    BlizzardCharacterSyncAdapter,
    BlizzardContentProvider,
    DungeonQuestsService,
    BossEncountersService,
    WowItemMetaService,
    WowFactsModule,
    GuildsCoreModule,
  ],
})
export class WowCommonModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WowCommonModule.name);
  private activatedHandler?: (payload: { slug: string }) => void;
  private installedHandler?: (payload: { slug: string }) => void;
  private uninstalledHandler?: (payload: { slug: string }) => void;

  constructor(
    private readonly pluginRegistry: PluginRegistryService,
    private readonly eventEmitter: EventEmitter2,
    private readonly characterSyncAdapter: BlizzardCharacterSyncAdapter,
    private readonly contentProvider: BlizzardContentProvider,
    private readonly cronRegistrar: WowCronRegistrar,
    private readonly dungeonQuestsService: DungeonQuestsService,
    private readonly bossEncountersService: BossEncountersService,
    private readonly identityProvider: WowForeverIdentityProvider,
    private readonly hubKindAdapter: WowHubKindAdapter,
    private readonly companionRegistry: CompanionHandlerRegistry,
    private readonly ledgerlink: WowLedgerlinkHandler,
    private readonly addonErrors: WowAddonErrorsHandler,
    @Inject(WOW_BOOT_SEED_ENABLED) private readonly bootSeedEnabled: boolean,
  ) {}

  async onModuleInit(): Promise<void> {
    // ROK-1964: outside bestEffortInit — a bad registration is a boot error,
    // and a failed seed must not leave the contract unhandled. The registry
    // resolves it only while `blizzard` is active.
    this.companionRegistry.register(WOW_COMMON_MANIFEST.id, this.ledgerlink);
    this.companionRegistry.register(WOW_COMMON_MANIFEST.id, this.addonErrors);
    await bestEffortInit('WowCommonModule.init', this.logger, async () => {
      this.pluginRegistry.registerManifest(WOW_COMMON_MANIFEST);
      await this.pluginRegistry.ensureInstalled(WOW_COMMON_MANIFEST.id);
      this.registerAdapters();
      await runWowBootSeed(this.bootSeedEnabled, () =>
        seedWowReferenceData(
          this.dungeonQuestsService,
          this.bossEncountersService,
          this.logger,
        ),
      );
      this.registerEventHandlers();
    });
  }

  /** Handle plugin install: register adapters + seed data. */
  private handleInstalled(payload: { slug: string }): void {
    if (payload.slug !== WOW_COMMON_MANIFEST.id) return;
    this.registerAdapters();
    this.dungeonQuestsService
      .seedQuests()
      .catch((err) =>
        this.logger.error(`Failed to seed dungeon quests on install: ${err}`),
      );
    this.bossEncountersService
      .seedBosses()
      .catch((err) =>
        this.logger.error(`Failed to seed boss encounters on install: ${err}`),
      );
  }

  /** Handle plugin uninstall: drop seed data. */
  private handleUninstalled(payload: { slug: string }): void {
    if (payload.slug !== WOW_COMMON_MANIFEST.id) return;
    this.dungeonQuestsService
      .dropQuests()
      .catch((err) =>
        this.logger.error(`Failed to drop dungeon quests on uninstall: ${err}`),
      );
    this.bossEncountersService
      .dropBosses()
      .catch((err) =>
        this.logger.error(
          `Failed to drop boss encounters on uninstall: ${err}`,
        ),
      );
  }

  /** Register event handlers for plugin lifecycle events. */
  private registerEventHandlers(): void {
    this.activatedHandler = (payload) => {
      if (payload.slug === WOW_COMMON_MANIFEST.id) this.registerAdapters();
    };
    this.installedHandler = (payload) => this.handleInstalled(payload);
    this.uninstalledHandler = (payload) => this.handleUninstalled(payload);
    this.eventEmitter.on(PLUGIN_EVENTS.ACTIVATED, this.activatedHandler);
    this.eventEmitter.on(PLUGIN_EVENTS.INSTALLED, this.installedHandler);
    this.eventEmitter.on(PLUGIN_EVENTS.UNINSTALLED, this.uninstalledHandler);
  }

  onModuleDestroy(): void {
    const handlers = [
      [PLUGIN_EVENTS.ACTIVATED, this.activatedHandler],
      [PLUGIN_EVENTS.INSTALLED, this.installedHandler],
      [PLUGIN_EVENTS.UNINSTALLED, this.uninstalledHandler],
    ] as const;
    for (const [event, handler] of handlers)
      if (handler) this.eventEmitter.removeListener(event, handler);
  }

  private registerAdapters(): void {
    for (const slug of this.characterSyncAdapter.gameSlugs) {
      this.pluginRegistry.registerAdapter(
        EXTENSION_POINTS.CHARACTER_SYNC,
        slug,
        this.characterSyncAdapter,
        // ROK-2333: suspends with the plugin, at boot too — the invite resolve
        // reads the adapter's presence as "the character import is on".
        { ownerPluginId: WOW_COMMON_MANIFEST.id },
      );
    }

    for (const slug of this.contentProvider.gameSlugs) {
      this.pluginRegistry.registerAdapter(
        EXTENSION_POINTS.CONTENT_PROVIDER,
        slug,
        this.contentProvider,
      );
    }

    for (const slug of this.identityProvider.gameSlugs) {
      this.pluginRegistry.registerAdapter(
        EXTENSION_POINTS.CHARACTER_IDENTITY,
        slug,
        this.identityProvider,
      );
    }

    this.pluginRegistry.registerAdapter(
      EXTENSION_POINTS.CRON_REGISTRAR,
      WOW_COMMON_MANIFEST.id,
      this.cronRegistrar,
      // ROK-1969 D5: every job is Blizzard-scoped — suspends with the plugin.
      { ownerPluginId: WOW_COMMON_MANIFEST.id },
    );
    this.registerHubKind();
  }

  /** ROK-1830 hub kind (core resolves it; event tagging is core since ROK-1831). */
  private registerHubKind(): void {
    // ROK-1830: WoW owns the `wow_guild` hub kind (core resolves it by kind).
    this.pluginRegistry.registerAdapter(
      EXTENSION_POINTS.HUB_KIND,
      this.hubKindAdapter.kind,
      this.hubKindAdapter,
      { ownerPluginId: WOW_COMMON_MANIFEST.id },
    );
  }
}
