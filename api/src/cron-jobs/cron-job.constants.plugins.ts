/**
 * Cron metadata for plugin-owned jobs, spread into `CORE_JOB_METADATA`
 * (split out to keep `cron-job.constants.ts` under the 300-line cap).
 * Keys match the NestJS SchedulerRegistry names (class.method format).
 */
import type { CoreJobMetadata } from './cron-job.constants';

export const PLUGIN_JOB_METADATA: Record<string, CoreJobMetadata> = {
  // ROK-1933 D5: the Valheim suggested-claim DM scan.
  ValheimClaimSuggestCron_scan: {
    description:
      'DMs the single likely owner of an unclaimed Valheim character played 10+ minutes in a live Quick Play, asking them to claim it, every 5 minutes',
    category: 'Notifications',
  },
  // ROK-1953 D5: Core's nightly Steam achievements refresh.
  SteamAppStatsProcessor_scheduledRefresh: {
    description:
      'Refreshes Steam achievements for members of game hubs whose game has Steam stats enabled, nightly at 04:30',
    category: 'Data Sync',
  },
  // ROK-2187: Core's GG <year> delivery (announce once, then paced DMs).
  GgDeliveryCron_tick: {
    description:
      'Delivers GG <year> on the configured December day: computes every snapshot, posts the announcement once, then sends up to 25 player notifications every 5 minutes',
    category: 'Notifications',
  },
  // ROK-2284: Core's sign-in reminder DMs (direct, never the notification queue).
  SigninReminderCron_tick: {
    description:
      'DMs guild members who have never signed in to Raid Ledger a /login reminder, at most 25 per hour, every few weeks up to a lifetime maximum (admin settings)',
    category: 'Notifications',
  },
  // ROK-2208 §5.6: Core's hub Forum → Discord outbound retry sweep.
  HubForumDiscordSync_retrySweep: {
    description:
      'Retries hub Forum posts and replies that did not reach the linked Discord forum (up to 5 attempts, backing off), every 5 minutes',
    category: 'Data Sync',
  },
  // ROK-2208 §5.7: Core's event-thread Discord lock sweep.
  HubForumDiscordSync_eventLockSweep: {
    description:
      'Closes (locks and archives) event, poll and lineup posts in the Discord forum 1 hour after they end, and reopens them if the event is rescheduled, every 5 minutes',
    category: 'Data Sync',
  },
  // ROK-1957 D-9: the BG3 plugin's nightly save-history thinning.
  Bg3HistoryRetentionCron_prune: {
    description:
      'Thins Baldur’s Gate 3 save history older than 90 days to one save per play session, nightly at 05:15',
    category: 'Maintenance',
  },
  // ROK-2099 D7: the Blizzard plugin's addon-error retention.
  WowAddonErrorsRetention_prune: {
    description:
      'Deletes WoW addon errors uploaded by the Companion that have not been seen for 90 days, nightly at 05:45',
    category: 'Maintenance',
  },
  // ROK-2458: the Blizzard plugin's MOTD-follows-events sweep.
  'wow-guild-motd-events-sweep': {
    description:
      'Rewrites the Message of the Day of every WoW guild that follows its events, so it tracks open spots as time passes, every 15 minutes',
    category: 'Data Sync',
  },
  // ROK-1959 D-3: the BG3 plugin's save-picture copy into hub Galleries.
  Bg3GalleryCron_sync: {
    description:
      'Copies one save picture per closed Baldur’s Gate 3 play session into the hub Gallery, every 15 minutes',
    category: 'Data Sync',
  },
  // ROK-2410: the Twitch plugin's live-status poll.
  TwitchLivePoll_tick: {
    description:
      'Checks which members with a linked Twitch channel are live right now, so the live badge appears and clears, every 2 minutes',
    category: 'Data Sync',
  },
};
