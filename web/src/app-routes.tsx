/**
 * Application route tree extracted from App.tsx.
 * All lazy-loaded components are imported from lazy-routes.ts.
 */
import { Routes, Route, Navigate } from 'react-router-dom';
import { AuthGuard } from './components/auth';
import { RootRedirect } from './components/RootRedirect';
import { RedirectKeepingLocation } from './components/routing/redirect-keeping-location';
import { LegacyHubRedirect } from './components/routing/legacy-hub-redirect';
import { NasOnlyRoute } from './components/admin/nas-only-route';
import { PluginRoute } from './components/routing/plugin-route';
import { LegacyCalendarsRedirect, LegacySendEventsRedirect } from './components/features/calendar-sync/calendar-legacy-redirects';
import { AuthSuccessPage } from './pages/auth-success-page';
import { FirstTimePage } from './pages/first-time-page';
import { PublicLineupPage } from './pages/public/PublicLineupPage';

import {
  JoinPage, InvitePage, PollSharePage, HubInvitePage, PrivacyPage,
  CalendarPage, EventsPage, EventDetailPage, CreateEventPage, PlanEventPage, EditEventPage,
  GamesPage, GameDetailPage, LfgGroupPage, LineupDetailPage, SchedulingPollPage, CharacterDetailPage, GuildPage,
  PlayersPage, EventMetricsPage,
  InsightsHubPage, InsightsCommunityTab, InsightsEventsTab,
  UserProfilePage, OnboardingWizardPage,
  ProfileLayout, PreferencesPanel,
  NotificationsPanel, ProfileGameTimePanel, SendEventsPanel,
  CharactersPanel, WatchedGamesPanel,
  AvatarPanel, IntegrationsPanel, AccountPanel,
  AdminSettingsLayout, AdminSetupWizard,
  GeneralPanel, RolesPanel, DemoDataPanel,
  IgdbPanel, SteamPanel, ItadPanel, CooptimusPanel, CalendarSyncPanel, PluginsPanel, PluginIntegrationPanel,
  CronJobsPanel, GgPanel, GgPreviewPage, BackupsPanel, LogsPanel, AddonErrorsPage, HubsPanel, HubsDirectoryPage,
  DiscordOverviewPage, DiscordAuthPage,
  DiscordConnectionPage, DiscordChannelsPage,
  DiscordFeaturesPage, DiscordLifecyclePage,
  LineupWireframesRoute, LineupWireframesIndexRoute,
  SimplifyWireframesPage,
  BindingAdminWireframesPage,
  DesignSystemPage,
  SchedulingWireframesPage, ServerScheduleWireframesPage, CommunityHubWireframesPage, HubPostsWireframesPage, ViewportProbePage,
  ValheimCharacterPage,
  CompanionLinkPage,
  ClaimPage, SigninLinkPage, NotFoundPage,
  GgYearPage,
  GgArchivePage,
  GgLatestRedirect,
  GgPublicPage,
  PublicGuildCardPage, PublicGuildCardNotFoundPage,
} from './lazy-routes';

function ProfileRoutes() {
  return (
    <Route path="/profile" element={<ProfileLayout />}>
      <Route path="avatar" element={<AvatarPanel />} />
      <Route path="integrations" element={<IntegrationsPanel />} />
      <Route path="preferences" element={<PreferencesPanel />} />
      <Route path="notifications" element={<NotificationsPanel />} />
      <Route path="gaming/game-time" element={<ProfileGameTimePanel />} />
      <Route path="integrations/calendars/send/:connectionId" element={<SendEventsPanel />} />
      <Route path="gaming/characters" element={<CharactersPanel />} />
      <Route path="gaming/watched-games" element={<WatchedGamesPanel />} />
      <Route path="account" element={<AccountPanel />} />
      {/* backward-compat redirects (ROK-548) */}
      <Route path="identity" element={<Navigate to="/profile/avatar" replace />} />
      <Route path="identity/discord" element={<Navigate to="/profile/integrations" replace />} />
      <Route path="identity/avatar" element={<Navigate to="/profile/avatar" replace />} />
      <Route path="preferences/appearance" element={<Navigate to="/profile/preferences" replace />} />
      <Route path="preferences/timezone" element={<Navigate to="/profile/preferences" replace />} />
      <Route path="preferences/notifications" element={<RedirectKeepingLocation to="/profile/notifications" />} />
      <Route path="gaming" element={<Navigate to="/profile/gaming/game-time" replace />} />
      {/* ROK-1780: Calendars moved inline onto My Integrations; the query string carries OAuth feedback */}
      <Route path="gaming/calendars" element={<LegacyCalendarsRedirect />} />
      <Route path="gaming/calendars/send/:connectionId" element={<LegacySendEventsRedirect />} />
      <Route path="danger/delete-account" element={<Navigate to="/profile/account" replace />} />
    </Route>
  );
}

/** Core admin integration panels (a fragment, called inline like ProfileRoutes). */
function AdminIntegrationRoutes() {
  return (
    <>
      <Route path="integrations/igdb" element={<IgdbPanel />} />
      <Route path="integrations/steam" element={<SteamPanel />} />
      <Route path="integrations/itad" element={<ItadPanel />} />
      <Route path="integrations/cooptimus" element={<NasOnlyRoute><CooptimusPanel /></NasOnlyRoute>} />
      <Route path="integrations/calendar-sync" element={<CalendarSyncPanel />} />
    </>
  );
}

/** Admin → General → GG and its admin-only "Preview my GG" story (ROK-2187). */
/** Logs, then the `blizzard` plugin's Addon errors page (ROK-2099; ROK-2358: PluginRoute redirects while the plugin is off). */
function LogsAdminRoutes() {
  return (
    <>
      <Route path="general/logs" element={<LogsPanel />} />
      <Route path="general/addon-errors" element={<PluginRoute slug="blizzard" fallback={<Navigate to="/admin/settings/general" replace />}><AddonErrorsPage /></PluginRoute>} />
    </>
  );
}

function GgAdminRoutes() {
  return (
    <>
      <Route path="general/gg" element={<GgPanel />} />
      <Route path="general/gg/preview/:year" element={<GgPreviewPage />} />
    </>
  );
}

function AdminSettingsRoutes() {
  return (
    <Route path="/admin/settings" element={<AdminSettingsLayout />}>
      <Route path="general" element={<GeneralPanel />} />
      <Route path="general/roles" element={<RolesPanel />} />
      <Route path="general/data" element={<NasOnlyRoute><DemoDataPanel /></NasOnlyRoute>} />
      <Route path="general/lineup" element={<Navigate to="/admin/settings/general" replace />} />
      <Route path="general/cron-jobs" element={<CronJobsPanel />} />
      {GgAdminRoutes()}
      <Route path="general/backups" element={<BackupsPanel />} />
      {LogsAdminRoutes()}
      <Route path="general/hubs" element={<HubsPanel />} />
      {AdminIntegrationRoutes()}
      <Route path="discord" element={<DiscordOverviewPage />} />
      <Route path="discord/auth" element={<DiscordAuthPage />} />
      <Route path="discord/connection" element={<DiscordConnectionPage />} />
      <Route path="discord/channels" element={<DiscordChannelsPage />} />
      <Route path="discord/features" element={<DiscordFeaturesPage />} />
      <Route path="discord/lifecycle" element={<DiscordLifecyclePage />} />
      <Route path="integrations" element={<Navigate to="/admin/settings/discord" replace />} />
      <Route path="integrations/discord" element={<Navigate to="/admin/settings/discord" replace />} />
      <Route path="integrations/discord-bot" element={<Navigate to="/admin/settings/discord/connection" replace />} />
      <Route path="integrations/channel-bindings" element={<Navigate to="/admin/settings/discord/channels" replace />} />
      <Route path="integrations/plugin/discord/*" element={<Navigate to="/admin/settings/discord" replace />} />
      <Route path="integrations/plugin/:pluginSlug/:integrationKey" element={<PluginIntegrationPanel />} />
      <Route path="plugins" element={<PluginsPanel />} />
      <Route path="appearance" element={<Navigate to="/admin/settings/general" replace />} />
    </Route>
  );
}

/**
 * ROK-1193 spike — lineup UX wireframes, plus the ROK-1539 design-system
 * reference (all DEMO_MODE-gated).
 * Each component redirects to / when demoMode is false.
 */
function DevWireframeRoutes() {
  return (
    <>
      <Route path="/dev/wireframes/lineup" element={<LineupWireframesIndexRoute />} />
      <Route path="/dev/wireframes/lineup/:page/:persona/:state" element={<LineupWireframesRoute />} />
      <Route path="/dev/wireframes/simplify" element={<SimplifyWireframesPage />} />
      <Route path="/dev/wireframes/binding-admin" element={<BindingAdminWireframesPage />} />
      <Route path="/dev/design-system" element={<DesignSystemPage />} />
      <Route path="/dev/wireframes/scheduling" element={<SchedulingWireframesPage />} />
      <Route path="/dev/wireframes/server-schedule" element={<ServerScheduleWireframesPage />} />
      <Route path="/dev/wireframes/community-hubs" element={<CommunityHubWireframesPage />} />
      <Route path="/dev/wireframes/hub-posts" element={<HubPostsWireframesPage />} />
      <Route path="/dev/viewport-probe" element={<ViewportProbePage />} />
    </>
  );
}

/** All application routes */
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      {/* Keep `?error=&reason=`: Discord + Google sign-in refusals land on /login (ROK-2371). */}
      <Route path="/login" element={<RedirectKeepingLocation to="/" />} />
      <Route path="/auth/success" element={<AuthSuccessPage />} />
      {/* ROK-2371 D1a: an unknown Google/Discord identity — link it to an account or create one. */}
      <Route path="/auth/first-time" element={<FirstTimePage />} />
      <Route path="/join" element={<JoinPage />} />
      <Route path="/i/:code" element={<InvitePage />} />
      <Route path="/p/lineup/:slug" element={<PublicLineupPage />} />
      <Route path="/p/poll/:token" element={<PollSharePage />} />
      <Route path="/w/:slug" element={<GgPublicPage />} />
      <Route path="/p/guild/:slug" element={<PluginRoute slug="blizzard" fallback={<PublicGuildCardNotFoundPage />}><PublicGuildCardPage /></PluginRoute>} />
      <Route path="/h/:token" element={<HubInvitePage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/claim" element={<ClaimPage />} />
      {/* ROK-2283: Discord /login one-time link — tap to continue, never auto-redeemed. */}
      <Route path="/signin-link" element={<SigninLinkPage />} />
      {/* ROK-1891: old hub links (Discord, notifications, bookmarks) → /hubs/… */}
      <Route path="/guilds/:id" element={<LegacyHubRedirect />} />
      <Route path="/guilds/:id/*" element={<LegacyHubRedirect />} />

      <Route element={<AuthGuard />}>
        <Route path="/onboarding" element={<OnboardingWizardPage />} />
        <Route path="/admin/setup" element={<AdminSetupWizard />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/gg" element={<GgLatestRedirect />} />
        <Route path="/gg/archive" element={<GgArchivePage />} />
        <Route path="/gg/:year" element={<GgYearPage />} />
        <Route path="/games" element={<GamesPage />} />
        <Route path="/games/:id" element={<GameDetailPage />} />
        <Route path="/hubs" element={<HubsDirectoryPage />} />
        <Route path="/lfg/:gameSlug" element={<LfgGroupPage />} />
        <Route path="/lfg/:gameSlug/:groupKey" element={<LfgGroupPage />} />
        <Route path="/community-lineup/:id" element={<LineupDetailPage />} />
        <Route path="/community-lineup/:lineupId/schedule/:matchId" element={<SchedulingPollPage />} />
        <Route path="/characters/:id" element={<CharacterDetailPage />} />
        <Route path="/hubs/:id" element={<GuildPage />} />
        {/* ROK-2149: a roster member with no character — the same page, read-only. */}
        <Route path="/hubs/:id/members/:memberId" element={<CharacterDetailPage />} />
        <Route path="/valheim/characters/:id" element={<PluginRoute slug="valheim"><ValheimCharacterPage /></PluginRoute>} />
        <Route path="/players" element={<PlayersPage />} />
        {/* ROK-1955: Companion device approval; `#code=` may pre-fill it. */}
        <Route path="/link" element={<CompanionLinkPage />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/event-metrics" element={<Navigate to="/insights/events" replace />} />
        <Route path="/insights" element={<InsightsHubPage />}>
          <Route index element={<Navigate to="/insights/community" replace />} />
          <Route path="community" element={<InsightsCommunityTab />} />
          <Route path="events" element={<InsightsEventsTab />} />
        </Route>
        <Route path="/events/new" element={<CreateEventPage />} />
        <Route path="/events/plan" element={<PlanEventPage />} />
        <Route path="/events/:id/metrics" element={<EventMetricsPage />} />
        <Route path="/events/:id" element={<EventDetailPage />} />
        <Route path="/events/:id/edit" element={<EditEventPage />} />
        <Route path="/users/:userId" element={<UserProfilePage />} />
        {DevWireframeRoutes()}
        {ProfileRoutes()}
        {AdminSettingsRoutes()}
      </Route>

      {/* ROK-2319: anything unmatched — public, so a signed-out visitor sees it too. Ranks below every other route. */}
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
