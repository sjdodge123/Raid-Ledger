/**
 * ROK-2393 — provisions the empty, mentionable `event` role on bot connect
 * (and lazily on first use) and keeps it empty. Part of the Core
 * `event.roster-ping` behaviour: it registers nothing of its own, it only
 * tells the roster-ping listener which role mention counts as `@event`.
 *
 * Without Manage Roles (or when a role named `event` already has members)
 * it logs one warning per process and returns null — the plain-text
 * `@event` keeps working. One resolution per connection (memoised promise),
 * so a failure never turns into a retry storm; the next connect retries.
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
  type EventRoleGuild,
  type EventRoleResolution,
} from './event-roster-role';

const ROLE_KEY = SETTING_KEYS.DISCORD_EVENT_ROLE_ID;

/** The resolved role: its id, and whether the bot may strip it. */
interface ResolvedRole {
  id: string;
  editable: boolean;
}

@Injectable()
export class EventRosterRoleService {
  private readonly logger = new Logger(EventRosterRoleService.name);
  private readonly binding = new DiscordListenerBinding(
    this.logger,
    'event role',
  );
  private pending: Promise<ResolvedRole | null> | null = null;
  private inFlight = false;
  private warned = false;
  private warnedEditable = false;

  constructor(
    private readonly clientService: DiscordBotClientService,
    private readonly settings: SettingsService,
  ) {}

  @OnEvent(DISCORD_BOT_EVENTS.CONNECTED)
  handleBotConnected(): void {
    this.forget();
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
    this.forget();
  }

  /** The `event` role's id, or null when it is missing and can't be made. */
  async roleId(): Promise<string | null> {
    return (await this.resolved())?.id ?? null;
  }

  /** Strip the role from a member who gained it, so it never pings anyone. */
  async keepEmpty(member: GuildMember): Promise<void> {
    try {
      const role = await this.resolved();
      if (role === null || !role.editable) return;
      if (await stripEventRole(member, role.id)) {
        this.logger.log(`Removed the @event role from member ${member.id}`);
      }
    } catch (err) {
      this.logger.warn(`Could not strip the @event role: ${errText(err)}`);
    }
  }

  /**
   * Drop a SETTLED resolution so the next use resolves again. One still in
   * flight is kept: a second resolve could create a second role.
   */
  private forget(): void {
    if (!this.inFlight) this.pending = null;
  }

  /** One resolution per connection (memoised), never rejecting. */
  private resolved(): Promise<ResolvedRole | null> {
    if (this.pending) return this.pending;
    this.inFlight = true;
    this.pending = this.resolve()
      .catch((err: unknown) => {
        this.warnOnce(`could not provision it (${errText(err)})`);
        return null;
      })
      .finally(() => {
        this.inFlight = false;
      });
    return this.pending;
  }

  private async resolve(): Promise<ResolvedRole | null> {
    const guild = this.clientService.getGuild();
    if (!guild) return null;
    const stored = await this.settings.get(ROLE_KEY);
    const roles = eventRoleGuild(guild);
    const found = await resolveEventRole(roles, stored);
    if (found.status === 'no_permission') {
      this.warnOnce('the bot needs Manage Roles to create it');
      return null;
    }
    if (found.status === 'occupied') {
      this.warnOnce(
        'a role named "event" already has members, so mentioning it would ' +
          'ping them — rename or remove that role',
      );
      return null;
    }
    this.noteResolved(found);
    if (found.id !== stored) await this.settings.set(ROLE_KEY, found.id);
    if (found.status === 'found' && found.editable) {
      await this.stripHolders(roles, found.id);
    }
    return { id: found.id, editable: found.editable };
  }

  /**
   * The role is bot-owned and must stay empty: strip it from anyone who
   * gained it while the bot was offline (ROK-2393 Codex P2). Best effort —
   * a failure warns and keeps the role in use.
   */
  private async stripHolders(
    roles: EventRoleGuild,
    roleId: string,
  ): Promise<void> {
    try {
      for (const member of await roles.holdersOf(roleId)) {
        if (await stripEventRole(member, roleId)) {
          this.logger.log(`Removed the @event role from member ${member.id}`);
        }
      }
    } catch (err) {
      this.logger.warn(`Could not empty the @event role: ${errText(err)}`);
    }
  }

  private noteResolved(found: EventRoleResolution): void {
    if (found.status === 'found' && !found.mentionable) {
      this.logger.warn('The @event role is not mentionable — no autocomplete');
    }
    if (found.status === 'created') this.logger.log('Created the @event role');
    if ('editable' in found && !found.editable && !this.warnedEditable) {
      this.warnedEditable = true;
      this.logger.warn(
        "The @event role sits above the bot's highest role, so the bot " +
          'cannot keep it empty — move the bot role above it.',
      );
    }
  }

  private warnOnce(why: string): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(
      `No @event role: ${why}. Plain-text @event still pings the roster; ` +
        'or create an empty, mentionable role named "event" yourself.',
    );
  }
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
