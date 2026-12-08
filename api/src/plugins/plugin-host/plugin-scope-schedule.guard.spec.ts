/**
 * ROK-2436 — a deactivated plugin's scheduled work and boot hooks must not run.
 *
 * Every `@Cron` / `@Interval` / `@Timeout` method and every `onModuleInit` /
 * `onApplicationBootstrap` under `api/src/plugins/<x>/` (x not core /
 * plugin-host) contains an active check (own body or one same-class call
 * deep) or the `// plugin-scope: cleanup` marker — or is allowlisted below
 * with its owner plugin id and a tagged reason (`SCHEDULE_REASON`). A `gap:`
 * entry is a real gap awaiting its own story (TECH-DEBT-BACKLOG 2026-12-08);
 * never add one to make this pass. The owner plugin must own the folder
 * (wow-common → blizzard). Crons registered through `CRON_REGISTRAR`
 * are gated by `CronManagerService` and are not decorator crons.
 * Scanner: `common/testing/hub-registration-scan.schedule.ts`.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ScanSource } from '../../common/testing/hub-registration-scan';
import {
  scheduleScopeViolations,
  scopedScheduledSites,
  type ScheduleAllowlist,
} from '../../common/testing/hub-registration-scan.schedule';

const SRC = path.resolve(__dirname, '../..');

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) return walk(full);
    const isSource = d.name.endsWith('.ts') && !d.name.endsWith('.spec.ts');
    return isSource ? [full] : [];
  });
}

const RAW: ScanSource[] = walk(SRC).map((file) => ({
  file: path.relative(SRC, file),
  text: fs.readFileSync(file, 'utf8'),
}));

/** Registers into an owner-aware registry / wires plugin lifecycle listeners; no IO. */
const REG = 'registration: wires a registry or lifecycle listener only';
const reg = (plugin: string) => ({ plugin, reason: REG });
/** `ensureInstalled` writes the plugin's own `plugins` row (the one `isActive` reads). */
const HOST =
  "host-bookkeeping: ensureInstalled writes this plugin's own install row via the plugin host, alongside manifest/adapter registration; no plugin behaviour runs";
const host = (plugin: string) => ({ plugin, reason: HOST });

const ALLOWLIST: ScheduleAllowlist = {
  // ---- Ruled exceptions (operator, 2026-12-08, INV-2351 (a)/(b)) ----
  'plugins/wow-common/wow-common.module.ts#WowCommonModule.onModuleInit': {
    plugin: 'blizzard',
    reason:
      'seed-data (ruled INV-2351, 2026-12-08): WoW reference-data boot seed, safe while the plugin is off; the hook also runs ensureInstalled and companion/adapter registration',
  },
  'plugins/twitch/announce/stream-announce-carryover.service.ts#StreamAnnounceCarryOverService.onApplicationBootstrap':
    {
      plugin: 'twitch',
      reason:
        'data-migration (ruled INV-2351, 2026-12-08): idempotent legacy-row carry-over, a no-op once the legacy rows are gone',
    },

  // ---- Gated deeper than one call ----
  // reconcile → reconcileOnce → enabledPanelUrl → isActive(PELICAN_PLUGIN_ID), pelican-presence.supervisor.ts:225, before any repo/factory IO.
  'plugins/pelican/presence/pelican-presence.supervisor.ts#PelicanPresenceSupervisor.onApplicationBootstrap':
    {
      plugin: 'pelican',
      reason:
        'service-checks-active: reconcile path checks isActive in enabledPanelUrl (:225)',
    },

  // ---- Core sign-in (operator ruling 2026-11-27) ----
  'plugins/discord/discord-auth.strategy.ts#DiscordAuthStrategy.onModuleInit': {
    plugin: 'discord',
    reason: 'core-auth: loads the sign-in strategy config',
  },

  // ---- Registration only ----
  'plugins/ai/ai.module.ts#AiModule.onModuleInit': reg('ai'),
  'plugins/bg3/bg3.module.ts#Bg3Module.onModuleInit': reg('bg3'),
  'plugins/bg3/claims/bg3-hub-claim.provider.ts#Bg3HubClaimProvider.onModuleInit':
    reg('bg3'),
  'plugins/bg3/gallery/bg3-gallery.registrations.ts#Bg3GalleryRegistrations.onModuleInit':
    reg('bg3'),
  'plugins/minecraft/minecraft.module.ts#MinecraftModule.onModuleInit':
    reg('minecraft'),
  'plugins/pelican/pelican-adapters.ts#PelicanAdapterRegistration.onModuleInit':
    reg('pelican'),
  'plugins/pelican/pelican.module.ts#PelicanModule.onModuleInit':
    reg('pelican'),
  'plugins/valheim/armory/identity/valheim-hub-claim.provider.ts#ValheimHubClaimProvider.onModuleInit':
    reg('valheim'),
  'plugins/valheim/armory/read/valheim-deaths-gallery-subject.ts#ValheimDeathsGallerySubject.onModuleInit':
    reg('valheim'),
  'plugins/valheim/armory/valheim-armory-import.cron.ts#ValheimArmoryImportCron.onModuleInit':
    reg('valheim'),
  'plugins/valheim/gg/valheim-gg.registration.ts#ValheimGgCardRegistration.onModuleInit':
    reg('valheim'),
  'plugins/valheim/screenshots/valheim-screenshots.module.ts#ValheimScreenshotsModule.onModuleInit':
    reg('valheim'),
  'plugins/valheim/valheim-adapters.ts#ValheimAdapterRegistration.onModuleInit':
    reg('valheim'),
  'plugins/valheim/valheim.module.ts#ValheimModule.onModuleInit':
    reg('valheim'),
  'plugins/wow-common/classic-activity-attribution.service.ts#ClassicActivityAttributionService.onModuleInit':
    reg('blizzard'),
  'plugins/wow-common/gg/wow-gg.registration.ts#WowGgCardRegistration.onModuleInit':
    reg('blizzard'),
  'plugins/wow-common/guilds/roster-claim/wow-hub-claim.provider.ts#WowHubClaimProvider.onModuleInit':
    reg('blizzard'),
  'plugins/wow-common/guilds/roster-insights/roster-insights.service.ts#RosterInsightsService.onModuleInit':
    reg('blizzard'),
  'plugins/wow-common/guilds/suggested-groups/suggested-groups.service.ts#SuggestedGroupsService.onModuleInit':
    reg('blizzard'),
  'plugins/wow-common/lfg/wow-lfg.registration.ts#WowLfgRegistration.onModuleInit':
    reg('blizzard'),

  // ---- Plugin-host bookkeeping (ensureInstalled) ----
  'plugins/discord/discord.module.ts#DiscordModule.onModuleInit':
    host('discord'),
  'plugins/twitch/twitch.module.ts#TwitchModule.onModuleInit': host('twitch'),

  // ---- Real gaps (ROK-2436; TECH-DEBT-BACKLOG 2026-12-08) ----
  // kick → startIfEmpty reads the import report and the overlay table (:139, :201)
  // BEFORE tryStart → canRun (:196); only the import run itself is gated.
  'plugins/wow-common/forever-quest-import/forever-quest-auto-import.service.ts#ForeverQuestAutoImportService.onApplicationBootstrap':
    {
      plugin: 'blizzard',
      reason:
        'gap: reads the import report and overlay table at boot while blizzard is off',
    },
  'plugins/ai/ai-chat/ai-chat.service.ts#AiChatService.onModuleInit': {
    plugin: 'ai',
    reason: 'gap: starts the in-memory session sweep timer while ai is off',
  },
  'plugins/wow-common/forever-config.service.ts#ForeverConfigService.onModuleInit':
    {
      plugin: 'blizzard',
      reason: 'gap: reads the Forever namespace prefix setting while off',
    },
  'plugins/wow-common/forever-quest-import/forever-quest-import.service.ts#ForeverQuestImportService.onModuleInit':
    {
      plugin: 'blizzard',
      reason: 'gap: settles an interrupted quest-import report while off',
    },
  // runTick checks isActive (twitch-live-poll.service.ts:69) inside executeWithTracking.
  'plugins/twitch/live/twitch-live-poll.cron.ts#tick': {
    plugin: 'twitch',
    reason: 'gap: enters executeWithTracking every 2 min while twitch is off',
  },
};

describe('ROK-2436 — plugin crons and boot hooks check that their plugin is active', () => {
  it('scans every non-core plugin cron and boot hook (non-vacuous)', () => {
    expect(scopedScheduledSites(RAW).length).toBeGreaterThanOrEqual(35);
  });

  it('every scoped cron / boot hook is checked, marked cleanup, or allowlisted', () => {
    expect(scheduleScopeViolations(RAW, ALLOWLIST)).toEqual([]);
  });
});
