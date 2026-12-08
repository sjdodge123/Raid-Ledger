import { DiscordNotificationEmbedService } from './discord-notification-embed.service';
import { SettingsService } from '../settings/settings.service';
import { EMBED_COLORS } from '../discord-bot/discord-bot.constants';
import { colorForState } from '../discord-bot/embeds/embed-chrome.helpers';
import { NOTIFICATION_TYPES } from '../drizzle/schema/notification-preferences';
import { NOTIFICATION_EMBED_STATES } from './notification-embed.helpers';

// Mock discord.js — uses shared mock from common/testing
jest.mock(
  'discord.js',
  () => jest.requireActual('../common/testing/discord-js-mock').discordJsMock,
);

describe('DiscordNotificationEmbedService — core', () => {
  let service: DiscordNotificationEmbedService;
  let mockSettingsService: { getClientUrl: jest.Mock };

  beforeEach(() => {
    delete process.env.CLIENT_URL;
    mockSettingsService = {
      getClientUrl: jest.fn().mockResolvedValue('http://localhost:5173'),
    };
    service = new DiscordNotificationEmbedService(
      mockSettingsService as unknown as SettingsService,
    );
  });

  describe('buildNotificationEmbed', () => {
    it('should return an embed and row', async () => {
      const { embed, row } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-1',
          type: 'event_reminder',
          title: 'Reminder',
          message: 'Your event is soon',
        },
        'Test Community',
      );

      expect(embed).toBeDefined();
      expect(row).toBeDefined();
    });

    it('should use REMINDER color for event_reminder type', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-1',
          type: 'event_reminder',
          title: 'Reminder',
          message: 'Your event is soon',
        },
        'Test Community',
      );

      // ROK-1477: re-pointed to the STATE. Both halves pin: the type
      // resolves to `needs_you`, and `needs_you` is EMBED_COLORS.REMINDER.
      expect(embed.toJSON().color).toBe(colorForState('needs_you'));
      expect(embed.toJSON().color).toBe(EMBED_COLORS.REMINDER);
    });

    it('should use ANNOUNCEMENT color for new_event type', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-2',
          type: 'new_event',
          title: 'New Event',
          message: 'A new event was created',
        },
        'Test Community',
      );

      // ROK-1477: re-pointed to the STATE. Both halves pin: the type
      // resolves to `announcing`, and `announcing` is EMBED_COLORS.ANNOUNCEMENT.
      expect(embed.toJSON().color).toBe(colorForState('announcing'));
      expect(embed.toJSON().color).toBe(EMBED_COLORS.ANNOUNCEMENT);
    });

    it('should use the announcing color for slot_vacated type', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-3',
          type: 'slot_vacated',
          title: 'Slot Open',
          message: 'A slot is now available',
        },
        'Test Community',
      );

      // ROK-1477: re-pointed to the STATE. Both halves pin: the type
      // resolves to `announcing`, and `announcing` is EMBED_COLORS.ANNOUNCEMENT.
      expect(embed.toJSON().color).toBe(colorForState('announcing'));
      expect(embed.toJSON().color).toBe(EMBED_COLORS.ANNOUNCEMENT);
    });

    it('should use the live color for bench_promoted type', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-4',
          type: 'bench_promoted',
          title: 'Promoted!',
          message: 'You have been promoted from bench',
        },
        'Test Community',
      );

      // ROK-1477: re-pointed to the STATE. Both halves pin: the type
      // resolves to `live`, and `live` is EMBED_COLORS.SIGNUP_CONFIRMATION.
      expect(embed.toJSON().color).toBe(colorForState('live'));
      expect(embed.toJSON().color).toBe(EMBED_COLORS.SIGNUP_CONFIRMATION);
    });

    it('should use REMINDER color for event_rescheduled type', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-5',
          type: 'event_rescheduled',
          title: 'Rescheduled',
          message: 'Event was rescheduled',
        },
        'Test Community',
      );

      // ROK-1477: re-pointed to the STATE. Both halves pin: the type
      // resolves to `needs_you`, and `needs_you` is EMBED_COLORS.REMINDER.
      expect(embed.toJSON().color).toBe(colorForState('needs_you'));
      expect(embed.toJSON().color).toBe(EMBED_COLORS.REMINDER);
    });

    it('should use ERROR color for event_cancelled type', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-cancel-1',
          type: 'event_cancelled',
          title: 'Event Cancelled',
          message: 'The event has been cancelled',
        },
        'Test Community',
      );

      // ROK-1477: re-pointed to the STATE. Both halves pin: the type
      // resolves to `cancelled`, and `cancelled` is EMBED_COLORS.ERROR.
      expect(embed.toJSON().color).toBe(colorForState('cancelled'));
      expect(embed.toJSON().color).toBe(EMBED_COLORS.ERROR);
    });

    it('should use cancel emoji for event_cancelled type', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-cancel-2',
          type: 'event_cancelled',
          title: 'Cancelled',
          message: 'Event cancelled',
        },
        'Community',
      );

      const json = embed.toJSON() as { title: string };
      expect(json.title).toContain('\u274C');
    });

    it('should add eventTitle field for event_cancelled when payload has eventTitle', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-cancel-3',
          type: 'event_cancelled',
          title: 'Event Cancelled',
          message: 'The raid was cancelled',
          payload: { eventTitle: 'Thursday Raid Night' },
        },
        'Community',
      );

      const json = embed.toJSON() as {
        fields: Array<{ name: string; value: string }>;
      };
      const eventField = json.fields?.find((f) => f.name === 'Event');
      expect(eventField).toBeDefined();
      expect(eventField?.value).toBe('Thursday Raid Night');
    });

    it('should include category label in footer for each notification type', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-footer-1',
          type: 'new_event',
          title: 'New Event',
          message: 'A new event was created',
        },
        'My Guild',
      );

      const json = embed.toJSON() as { footer: { text: string } };
      expect(json.footer.text).toBe('My Guild \u00B7 New Event');
    });

    it('should set community name as author and category footer', async () => {
      const communityName = 'My Raid Guild';
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-1',
          type: 'event_reminder',
          title: 'Test',
          message: 'Test message',
        },
        communityName,
      );

      const json = embed.toJSON() as {
        author: { name: string };
        footer: { text: string };
      };
      expect(json.author.name).toBe(communityName);
      expect(json.footer.text).toBe('My Raid Guild \u00B7 Event Reminder');
    });

    it('should include emoji in title', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-1',
          type: 'event_reminder',
          title: 'My Event',
          message: 'Test',
        },
        'Community',
      );

      const json = embed.toJSON() as { title: string };
      expect(json.title).toContain('My Event');
      expect(json.title).toContain('⏰');
    });

    it('should include "Adjust Notifications" button in action row', async () => {
      const { row } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-1',
          type: 'event_reminder',
          title: 'Test',
          message: 'Test',
        },
        'Community',
      );

      const rowJson = row.toJSON() as {
        components: Array<{ label: string; url: string }>;
      };
      const adjustButton = rowJson.components.find(
        (c) => c.label === 'Adjust Notifications',
      );
      expect(adjustButton).toBeDefined();
      // ROK-1797: a non-per-game type links its own settings row.
      expect(adjustButton?.url).toMatch(
        /\/profile\/notifications\?type=event_reminder#notif-event_reminder$/,
      );
    });

    it('links "Adjust Notifications" for a subscribed_game DM to the game page', async () => {
      const { row } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-sg-1',
          type: 'subscribed_game',
          title: 'Test',
          message: 'Test',
          payload: { gameId: 77 },
        },
        'Community',
      );
      const rowJson = row.toJSON() as {
        components: Array<{ label: string; url: string }>;
      };
      const adjustButton = rowJson.components.find(
        (c) => c.label === 'Adjust Notifications',
      );
      expect(adjustButton?.url).toMatch(
        /\/games\/77\?action=notifications&notif=notif-sg-1$/,
      );
    });

    it('should include "View Event" button when eventId is in payload for event_reminder', async () => {
      const { row } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-1',
          type: 'event_reminder',
          title: 'Test',
          message: 'Test',
          payload: { eventId: '42' },
        },
        'Community',
      );

      const rowJson = row.toJSON() as {
        components: Array<{ label: string; url: string }>;
      };
      const viewButton = rowJson.components.find(
        (c) => c.label === 'View Event',
      );
      expect(viewButton).toBeDefined();
      expect(viewButton?.url).toContain('/events/42');
      expect(viewButton?.url).toContain('notif=notif-1');
    });

    it('should include "Sign Up" button for new_event type when eventId present', async () => {
      const { row } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-2',
          type: 'new_event',
          title: 'New Event',
          message: 'Sign up now',
          payload: { eventId: '99' },
        },
        'Community',
      );

      const rowJson = row.toJSON() as {
        components: Array<{ label: string; url: string }>;
      };
      const signUpButton = rowJson.components.find(
        (c) => c.label === 'Sign Up',
      );
      expect(signUpButton).toBeDefined();
      expect(signUpButton?.url).toContain('/events/99');
    });

    it('should include "View Roster" button for slot_vacated type', async () => {
      const { row } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-3',
          type: 'slot_vacated',
          title: 'Slot Open',
          message: 'A slot opened',
          payload: { eventId: '10', slotName: 'Tank' },
        },
        'Community',
      );

      const rowJson = row.toJSON() as { components: Array<{ label: string }> };
      const rosterButton = rowJson.components.find(
        (c) => c.label === 'View Roster',
      );
      expect(rosterButton).toBeDefined();
    });

    it('should add eventTitle field for event_reminder when payload has eventTitle', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-1',
          type: 'event_reminder',
          title: 'Reminder',
          message: 'Coming up soon',
          payload: { eventTitle: 'Mythic Raid Night' },
        },
        'Community',
      );

      const json = embed.toJSON() as {
        fields: Array<{ name: string; value: string }>;
      };
      const eventField = json.fields?.find((f) => f.name === 'Event');
      expect(eventField).toBeDefined();
      expect(eventField?.value).toBe('Mythic Raid Night');
    });

    it('should add gameName field for new_event when payload has gameName', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-2',
          type: 'new_event',
          title: 'New Event',
          message: 'A new event',
          payload: { gameName: 'World of Warcraft' },
        },
        'Community',
      );

      const json = embed.toJSON() as {
        fields: Array<{ name: string; value: string }>;
      };
      const gameField = json.fields?.find((f) => f.name === 'Game');
      expect(gameField).toBeDefined();
      expect(gameField?.value).toBe('World of Warcraft');
    });

    it('should add slotName field for slot_vacated when payload has slotName', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-3',
          type: 'slot_vacated',
          title: 'Slot Open',
          message: 'Slot available',
          payload: { slotName: 'Healer' },
        },
        'Community',
      );

      const json = embed.toJSON() as {
        fields: Array<{ name: string; value: string }>;
      };
      const slotField = json.fields?.find((f) => f.name === 'Slot');
      expect(slotField).toBeDefined();
      expect(slotField?.value).toBe('Healer');
    });

    it('should use event start time as timestamp for event_reminder (ROK-545)', async () => {
      const eventStart = new Date('2026-02-28T21:00:00Z');
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-ts-1',
          type: 'event_reminder',
          title: 'Reminder',
          message: 'Your event is soon',
          payload: { eventId: 42, startTime: eventStart.toISOString() },
        },
        'Community',
      );

      const json = embed.toJSON() as unknown as { timestamp: Date };
      expect(json.timestamp.getTime()).toBe(eventStart.getTime());
    });

    it('should use event start time for event_cancelled (ROK-545)', async () => {
      const eventStart = new Date('2026-02-28T21:00:00Z');
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-ts-2',
          type: 'event_cancelled',
          title: 'Event Cancelled',
          message: 'Cancelled',
          payload: { eventId: 42, startTime: eventStart.toISOString() },
        },
        'Community',
      );

      const json = embed.toJSON() as unknown as { timestamp: Date };
      expect(json.timestamp.getTime()).toBe(eventStart.getTime());
    });

    // ROK-2435 depends on this: a reschedule DM's Confirm/Tentative is refused
    // when its embed timestamp is not the event's current start.
    it('stamps an event_rescheduled embed with payload.newStartTime (ROK-2435)', async () => {
      const newStartTime = '2026-12-20T15:00:00-05:00';
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-ts-resched',
          type: 'event_rescheduled',
          title: 'Event Rescheduled',
          message: 'Moved',
          payload: { eventId: 42, newStartTime },
        },
        'Community',
      );

      const ts = (embed.toJSON() as { timestamp?: Date | string }).timestamp;
      expect(ts && new Date(ts).toISOString()).toBe(
        new Date(newStartTime).toISOString(),
      );
    });

    it('should use current time as timestamp for non-event types (ROK-545)', async () => {
      const before = Date.now();
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-ts-3',
          type: 'achievement_unlocked',
          title: 'Achievement!',
          message: 'You got it',
        },
        'Community',
      );
      const after = Date.now();

      const json = embed.toJSON() as unknown as { timestamp: Date };
      expect(json.timestamp.getTime()).toBeGreaterThanOrEqual(before);
      expect(json.timestamp.getTime()).toBeLessThanOrEqual(after);
    });

    it('should use newStartTime for event_rescheduled when startTime is absent (ROK-545)', async () => {
      const newStart = new Date('2026-03-01T19:00:00Z');
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-ts-4',
          type: 'event_rescheduled',
          title: 'Rescheduled',
          message: 'Event moved',
          payload: { eventId: 42, newStartTime: newStart.toISOString() },
        },
        'Community',
      );

      const json = embed.toJSON() as unknown as { timestamp: Date };
      expect(json.timestamp.getTime()).toBe(newStart.getTime());
    });

    it('should use newStartTime (not startTime) for event_rescheduled when both are present (ROK-760)', async () => {
      const oldStart = new Date('2026-03-10T00:00:00Z');
      const newStart = new Date('2026-03-11T04:00:00Z');
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-ts-5',
          type: 'event_rescheduled',
          title: 'Rescheduled',
          message: 'Event moved',
          payload: {
            eventId: 42,
            oldStartTime: oldStart.toISOString(),
            newStartTime: newStart.toISOString(),
            startTime: oldStart.toISOString(),
          },
        },
        'Community',
      );

      const json = embed.toJSON() as unknown as { timestamp: Date };
      expect(json.timestamp.getTime()).toBe(newStart.getTime());
    });

    it('should not add fields when payload is not provided', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-1',
          type: 'event_reminder',
          title: 'Reminder',
          message: 'Test',
        },
        'Community',
      );

      const json = embed.toJSON() as { fields?: unknown[] };
      expect(json.fields).toBeUndefined();
    });

    it('should fall back to "Raid Ledger" when communityName is empty', async () => {
      const { embed } = await service.buildNotificationEmbed(
        {
          notificationId: 'notif-1',
          type: 'event_reminder',
          title: 'Test',
          message: 'Test',
        },
        '',
      );

      const json = embed.toJSON() as {
        author: { name: string };
        footer: { text: string };
      };
      expect(json.author.name).toBe('Raid Ledger');
      expect(json.footer.text).toBe('Raid Ledger \u00B7 Event Reminder');
    });
  });

  describe('buildWelcomeEmbed', () => {
    it('should return embed and row', async () => {
      const { embed, row } = await service.buildWelcomeEmbed('Test Community');
      expect(embed).toBeDefined();
      expect(row).toBeDefined();
    });

    it('should use ANNOUNCEMENT color by default', async () => {
      const { embed } = await service.buildWelcomeEmbed('Community');
      // ROK-1477: re-pointed to the STATE. Both halves pin: the type
      // resolves to `announcing`, and `announcing` is EMBED_COLORS.ANNOUNCEMENT.
      expect(embed.toJSON().color).toBe(colorForState('announcing'));
      expect(embed.toJSON().color).toBe(EMBED_COLORS.ANNOUNCEMENT);
    });

    it('ignores the branding accent colour \u2014 state owns the colour', async () => {
      // ROK-1477 A2: `buildWelcomeEmbed` no longer takes an accent override, so
      // this pin is RE-POINTED, not deleted.
      //
      // The old pin (`buildWelcomeEmbed('Community', '#38bdf8')` -> 0x38bdf8)
      // was VACUOUS: EMBED_COLORS.ANNOUNCEMENT is itself 0x38bdf8, so it passed
      // whether or not the accent path ran. A colour comparison therefore
      // cannot express "no accent can win" — the arity does. Adding the
      // parameter back fails this test.
      expect(service.buildWelcomeEmbed).toHaveLength(1);
      const { embed } = await service.buildWelcomeEmbed('Community');
      expect(embed.toJSON().color).toBe(colorForState('announcing'));
      expect(embed.toJSON().color).toBe(EMBED_COLORS.ANNOUNCEMENT);
    });

    it('should include community name in title', async () => {
      const { embed } = await service.buildWelcomeEmbed('Community');
      const json = embed.toJSON() as { title: string };
      expect(json.title).toBe('Welcome to Community!');
    });

    it('should include Raid Ledger in description', async () => {
      const { embed } = await service.buildWelcomeEmbed('My Guild');
      const json = embed.toJSON() as { description: string };
      expect(json.description).toContain('Raid Ledger');
    });

    it('should include "Notification Settings" button in row', async () => {
      const { row } = await service.buildWelcomeEmbed('Community');
      const rowJson = row.toJSON() as {
        components: Array<{ label: string; url: string }>;
      };
      const settingsButton = rowJson.components.find(
        (c) => c.label === 'Notification Settings',
      );
      expect(settingsButton).toBeDefined();
      // ROK-1797: the welcome link stays generic, on the canonical path.
      expect(settingsButton?.url).toMatch(/\/profile\/notifications$/);
    });

    it('should include feature fields', async () => {
      const { embed } = await service.buildWelcomeEmbed('Community');
      const json = embed.toJSON() as { fields: Array<{ name: string }> };
      const browseField = json.fields?.find(
        (f) => f.name === 'Browse & sign up for events',
      );
      const loopField = json.fields?.find((f) => f.name === 'Stay in the loop');
      const profileField = json.fields?.find(
        (f) => f.name === 'Set up your profile',
      );
      expect(browseField).toBeDefined();
      expect(loopField).toBeDefined();
      expect(profileField).toBeDefined();
    });
  });

  describe('buildBatchSummaryEmbed', () => {
    it('should include count in title', async () => {
      const { embed } = await service.buildBatchSummaryEmbed(
        'event_reminder',
        5,
        'Community',
      );

      const json = embed.toJSON() as { title: string };
      expect(json.title).toContain('5');
    });

    it('should include "Adjust Notifications" and "View All" buttons', async () => {
      const { row } = await service.buildBatchSummaryEmbed(
        'event_reminder',
        3,
        'Community',
      );

      const rowJson = row.toJSON() as {
        components: Array<{ label: string; url: string }>;
      };
      const viewAll = rowJson.components.find((c) => c.label === 'View All');
      const adjust = rowJson.components.find(
        (c) => c.label === 'Adjust Notifications',
      );
      expect(viewAll).toBeDefined();
      expect(adjust).toBeDefined();
      // ROK-1797: the digest deep-links its type's settings row, no notif id.
      expect(adjust?.url).toMatch(
        /\/profile\/notifications\?type=event_reminder#notif-event_reminder$/,
      );
      expect(viewAll?.url).toMatch(/\/profile\/notifications$/);
    });
  });

  describe('buildUnreachableNotificationMessage', () => {
    it('should return title and message', () => {
      const result = service.buildUnreachableNotificationMessage();
      expect(result.title).toBe('Discord DMs Unreachable');
      expect(result.message).toContain("couldn't reach you on Discord");
    });
  });

  // -------------------------------------------------------------------------
  // ROK-1477 AC7 — the DM half, at UNIT tier.
  //
  // §8 asked for this at smoke tier. It is not reachable there: the companion
  // bot can only read DM channels it is itself a party to, the notification DM
  // is sent by the Raid Ledger bot to a demo user, and Discord refuses
  // bot-to-bot DMs outright (50007 — `dm-notifications.test.ts:1-9` and
  // `:272-284` both record this, which is why that whole file asserts on API
  // rows and plaintext, never on a DM embed). A11's documented fallback.
  // The builder's OUTPUT is now smoke-tested too, through the DEMO_MODE render
  // seam (`tools/test-bot/src/smoke/tests/dm-embed-render.test.ts`); that
  // covers what the builder renders, not the DM that is actually sent.
  //
  // Not a tautology, because the chain is pinned in three independent places:
  // `notification-embed.helpers.state.spec.ts` pins the table against §4's
  // ruling LITERALLY, the per-type cases above pin two states against the
  // literal palette entries (`EMBED_COLORS.REMINDER` etc.), and this block
  // pins that the SERVICE actually renders the table's colour for all 23
  // types rather than for the six that happen to have a case. A `.setColor`
  // anywhere downstream of `createDmEmbed` — the exact shape of the
  // `getColorForType` defect — fails here and nowhere else.
  // -------------------------------------------------------------------------
  describe('every notification type renders its state colour (AC7)', () => {
    /** `#rrggbb`, so a failure reads as a colour instead of a decimal. */
    const hex = (color: number | undefined): string =>
      `#${(color ?? 0).toString(16).padStart(6, '0')}`;

    it.each([...NOTIFICATION_TYPES])(
      '%s renders colorForState(its state) and a non-empty author line',
      async (type) => {
        const { embed } = await service.buildNotificationEmbed(
          {
            notificationId: 'notif-ac7',
            type,
            title: 'Title',
            message: 'Message',
          },
          'My Raid Guild',
        );
        const json = embed.toJSON() as {
          color?: number;
          author?: { name?: string };
        };
        const state = NOTIFICATION_EMBED_STATES[type];
        expect(`${type} (${state}) → ${hex(json.color)}`).toBe(
          `${type} (${state}) → ${hex(colorForState(state))}`,
        );
        // §8's second half: the DM carries a chrome author line. The builder
        // passes no `authorLine`, so the chrome falls back to the community
        // name (`applyEmbedChrome`) — pinned literally at :210 for one type.
        expect(json.author?.name).toBe('My Raid Guild');
      },
    );

    it('spans exactly the five palette colours, named literally', () => {
      const distinct = [
        ...new Set(
          [...NOTIFICATION_TYPES].map((type) =>
            hex(colorForState(NOTIFICATION_EMBED_STATES[type])),
          ),
        ),
      ].sort();
      // The literal palette (`discord-bot.constants.ts:53-61`), so a state
      // remap that collapses or invents a DM colour reads as hexes, not as a
      // pair of expressions that moved together.
      expect(distinct).toEqual([
        '#34d399', // live — SIGNUP_CONFIRMATION
        '#38bdf8', // announcing — ANNOUNCEMENT
        '#64748b', // done — SYSTEM
        '#ef4444', // cancelled — ERROR
        '#f59e0b', // needs_you — REMINDER
      ]);
    });
  });
});
