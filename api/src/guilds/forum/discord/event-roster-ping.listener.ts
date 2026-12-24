/**
 * ROK-2390 §4.6 — `@event` in a Discord event or poll post. One listener
 * covers both Discord surfaces (a hub thread's post and a registry post in
 * the event-planning forum): it asks the core `EventRosterPingService`,
 * quietly tells the author about a cooldown / empty roster, and @mentions the
 * roster into
 * the subject's post on every `ROSTER_PING_SENT` (web pings included). A Core
 * behaviour (`event.roster-ping`).
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { CORE_PLUGIN_ID } from '@raid-ledger/contract';
import { Events, type Message } from 'discord.js';
import { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import { DISCORD_BOT_EVENTS } from '../../../discord-bot/discord-bot.constants';
import {
  DiscordListenerBinding,
  gatewayBinding,
} from '../../../discord-bot/listeners/discord-listener-binding';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { pingPrefix } from '../roster-ping/roster-ping.copy';
import {
  ROSTER_PING_SENT,
  type RosterPingSent,
} from '../roster-ping/roster-ping.events';
import type { RosterPingAuthor } from '../roster-ping/roster-ping.recipients';
import { EventRosterPingService } from '../roster-ping/roster-ping.service';
import {
  subjectLabel,
  type RosterPingSubject,
} from '../roster-ping/roster-ping.subject';
import {
  isRosterPingCandidate,
  quietReply,
  rosterReplyText,
} from './event-roster-ping.discord';
import {
  findLinkedAuthor,
  livePollRosterPost,
  liveRosterPost,
  resolveRosterThread,
} from './event-roster-ping.thread.queries';
import { roleMentionAsToken } from './event-roster-role';
import { EventRosterRoleService } from './event-roster-role.service';
import { HubForumDiscordOutboundGateway } from './hub-forum-discord-outbound.discord';
import { mentionMessages } from './hub-forum-discord-signup-pings';
import { resolvePingThread } from './hub-forum-discord-signup-pings.target';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

@Injectable()
export class EventRosterPingDiscordListener {
  private readonly logger = new Logger(EventRosterPingDiscordListener.name);
  private readonly binding = new DiscordListenerBinding(
    this.logger,
    'event roster ping',
  );
  /** Hub behaviour — read by the ownership guard's listener scan. */
  readonly hubBehaviour = 'event.roster-ping';
  readonly hubBehaviourKind = 'ingest-source';
  readonly ownerPluginId = CORE_PLUGIN_ID;

  constructor(
    private readonly clientService: DiscordBotClientService,
    @Inject(DrizzleAsyncProvider) private readonly db: ForumDiscordDb,
    private readonly pings: EventRosterPingService,
    private readonly outbound: HubForumDiscordOutboundGateway,
    private readonly role: EventRosterRoleService,
  ) {}

  @OnEvent(DISCORD_BOT_EVENTS.CONNECTED)
  handleBotConnected(): void {
    this.binding.attachToClient(this.clientService.getClient(), [
      gatewayBinding(Events.MessageCreate, (m: Message) => {
        this.handleMessage(m).catch((err: unknown) => {
          this.logger.error('Roster ping messageCreate failed:', err);
        });
      }),
    ]);
  }

  @OnEvent(DISCORD_BOT_EVENTS.DISCONNECTED)
  handleBotDisconnected(): void {
    this.binding.detach();
  }

  /** A guild thread message → maybe a roster ping (hub or non-hub post). */
  async handleMessage(m: Message): Promise<void> {
    if (!m.guildId || !m.channel.isThread()) return;
    const content = await this.contentOf(m);
    const candidate = {
      webhookId: m.webhookId,
      authorId: m.author.id,
      content,
    };
    if (!isRosterPingCandidate(candidate, this.botUserId())) return;
    const subject = await resolveRosterThread(this.db, m.channelId);
    if (!subject) return;
    const author = await this.authorOf(m);
    const outcome = await this.pings.request({
      ...subject,
      body: content,
      author,
    });
    const text = rosterReplyText(outcome, subject);
    if (text !== null) await quietReply(m, text);
  }

  /** A sent ping (any surface) → @mention the roster into the subject's post. */
  @OnEvent(ROSTER_PING_SENT, { async: true })
  async onSent(sent: RosterPingSent): Promise<void> {
    try {
      if (!this.outbound.isOnline()) return;
      const threadId = await this.livePostOf(sent);
      if (threadId === null) return;
      const prefix = pingPrefix(sent.authorName);
      for (const msg of mentionMessages(sent.discordIds, prefix)) {
        await this.outbound.mention(threadId, msg.content, msg.userIds);
      }
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      this.logger.error(`Roster ping ${subjectLabel(sent)}: ${why}`);
    }
  }

  /** The Discord post a sent ping lands in; null when there is no live one. */
  private async livePostOf(subject: RosterPingSubject): Promise<string | null> {
    if ('matchId' in subject) {
      return livePollRosterPost(this.db, subject.matchId);
    }
    const ref = await resolvePingThread(this.db, subject.eventId);
    return ref ? liveRosterPost(this.db, ref) : null;
  }

  /**
   * ROK-2393 — a mention of the empty `event` role counts as `@event`: it is
   * rewritten to the plain token, so detection, gate, recipients and the
   * shared cooldown are exactly the text form's.
   */
  private async contentOf(m: Message): Promise<string> {
    const roleId = await this.role.roleId();
    if (roleId === null || !m.mentions.roles.has(roleId)) return m.content;
    return roleMentionAsToken(m.content, roleId);
  }

  /** The author: their linked RL name preferred, else the Discord name. */
  private async authorOf(m: Message): Promise<RosterPingAuthor> {
    const linked = await findLinkedAuthor(this.db, m.author.id);
    const discordName =
      m.member?.displayName ?? m.author.globalName ?? m.author.username;
    return {
      userId: linked?.id ?? null,
      discordId: m.author.id,
      name: linked?.name ?? discordName,
    };
  }

  private botUserId(): string | null {
    return this.clientService.getClient()?.user?.id ?? null;
  }
}
