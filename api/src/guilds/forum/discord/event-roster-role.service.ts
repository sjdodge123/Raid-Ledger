/**
 * ROK-2393 — provisions the empty, mentionable `event` role on bot connect
 * (and lazily on first use) and keeps it empty. Part of the Core
 * `event.roster-ping` behaviour: it registers nothing of its own, it only
 * tells the roster-ping listener which role mention counts as `@event`.
 *
 * Without Manage Roles it logs one warning per process and returns null —
 * the plain-text `@event` keeps working. One resolution per connection
 * (memoised promise), so a failure never turns into a retry storm.
 */
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Events, type GuildMember, type PartialGuildMember } from 'discord.js';
import { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import { DISCORD_BOT_EVENTS } from '../../../discord-bot/discord-bot.constants';
import {
  DiscordListenerBinding,
  gatewayBinding,
} from '../../../discord-bot/listeners/discord-listener-binding';
import { SETTING_KEYS } from '../../../drizzle/schema/app-settings';
import { SettingsService } from '../../../settings/settings.service';
import {
  eventRoleGuild,
  resolveEventRole,
  stripEventRole,
} from './event-roster-role';

const ROLE_KEY = SETTING_KEYS.DISCORD_EVENT_ROLE_ID;

@Injectable()
export class EventRosterRoleService {
  private readonly logger = new Logger(EventRosterRoleService.name);
  private readonly binding = new DiscordListenerBinding(
    this.logger,
    'event role',
  );
  private pending: Promise<string | null> | null = null;
  private warned = false;

  constructor(
    private readonly clientService: DiscordBotClientService,
    private readonly settings: SettingsService,
  ) {}

  @OnEvent(DISCORD_BOT_EVENTS.CONNECTED)
  handleBotConnected(): void {
    this.pending = null;
    this.binding.attachToClient(this.clientService.getClient(), [
      gatewayBinding(
        Events.GuildMemberUpdate,
        (_old: GuildMember | PartialGuildMember, member: GuildMember) => {
          void this.keepEmpty(member);
        },
      ),
    ]);
    void this.roleId();
  }

  @OnEvent(DISCORD_BOT_EVENTS.DISCONNECTED)
  handleBotDisconnected(): void {
    this.binding.detach();
    this.pending = null;
  }

  /** The `event` role's id, or null when it is missing and can't be made. */
  roleId(): Promise<string | null> {
    this.pending ??= this.resolve().catch((err: unknown) => {
      this.warnOnce(`could not provision it (${errText(err)})`);
      return null;
    });
    return this.pending;
  }

  /** Strip the role from a member who gained it, so it never pings anyone. */
  async keepEmpty(member: GuildMember): Promise<void> {
    try {
      const id = await this.roleId();
      if (id !== null && (await stripEventRole(member, id))) {
        this.logger.log(`Removed the @event role from member ${member.id}`);
      }
    } catch (err) {
      this.logger.warn(`Could not strip the @event role: ${errText(err)}`);
    }
  }

  private async resolve(): Promise<string | null> {
    const guild = this.clientService.getGuild();
    if (!guild) return null;
    const stored = await this.settings.get(ROLE_KEY);
    const found = await resolveEventRole(eventRoleGuild(guild), stored);
    if (found.status === 'no_permission') {
      this.warnOnce('the bot needs Manage Roles to create it');
      return null;
    }
    if (found.status === 'found' && !found.mentionable) {
      this.logger.warn('The @event role is not mentionable — no autocomplete');
    }
    if (found.status === 'created') this.logger.log('Created the @event role');
    if (found.id !== stored) await this.settings.set(ROLE_KEY, found.id);
    return found.id;
  }

  private warnOnce(why: string): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(
      `No @event role: ${why}. Plain-text @event still pings the roster; ` +
        'or create a mentionable role named "event" yourself.',
    );
  }
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
