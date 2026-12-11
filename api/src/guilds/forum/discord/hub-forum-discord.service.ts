import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  HUB_FORUM_DISCORD_DEFAULT_CHANNEL_NAME as SHARED_NAME,
  type HubForumDiscordBindStep,
  type HubForumDiscordChannelOptions,
  type HubForumDiscordPreflight,
  type HubForumDiscordStatus,
  type PutHubForumDiscordInput,
} from '@raid-ledger/contract';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { isUniqueViolation } from '../../../events/signups-roster-slot.helpers';
import type { GuildActor } from '../../guild-access.service';
import {
  HubForumDiscordGateway,
  type ForumInfo,
} from './hub-forum-discord.gateway';
import {
  alreadyBound,
  channelPrivate,
  forumChannelName,
  forumDiscordError,
  healthOf,
  missingPerms,
  parseBindBody,
} from './hub-forum-discord.helpers';
import {
  channelOptions,
  findSharedForum,
  preflight,
  suggestedForumName,
} from './hub-forum-discord.picker';
import { HubForumBindLock } from './hub-forum-discord.bind-lock';
import {
  deleteBinding,
  deleteForumRow,
  findBinding,
  hubName,
  inUseChannelIds,
  insertBinding,
  listForumBindings,
  updateForum,
  upsertForum,
  type ForumDiscordDb,
} from './hub-forum-discord.queries';
import { HubForumDiscordRouteResolver } from './hub-forum-discord-route';
import { EventPlanningForumResolver } from './event-planning-forum.resolver';
import { EventPlanningBindClose } from './event-planning-posts.bind-close';
import { shareForumTags } from './hub-forum-discord.share';
import { HubForumDiscordDecor } from './hub-forum-discord-decor.apply';
import { WebhookCreateTimeoutError } from './hub-forum-discord-webhook.create';

/** ROK-2432 — what `precheck` hands the slow half of a bind. */
export interface PreparedBind {
  input: PutHubForumDiscordInput;
  discordGuildId: string;
}
/** ROK-2432 — progress of a bind (`queued` is the job runner's own). */
export type BindStepListener = (step: HubForumDiscordBindStep) => void;
const noStep: BindStepListener = () => undefined;

/**
 * ROK-2208 §5.1 — bind, unbind and read a hub's Discord forum. Route guards
 * (`GuildLeaderGuard` = `canManageDiscord`) decide who may call which.
 */
@Injectable()
export class HubForumDiscordService {
  private readonly logger = new Logger(HubForumDiscordService.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: ForumDiscordDb,
    private readonly gateway: HubForumDiscordGateway,
    private readonly routes: HubForumDiscordRouteResolver,
    private readonly decor: HubForumDiscordDecor,
    private readonly binds: HubForumBindLock,
    private readonly planningForum: EventPlanningForumResolver,
    private readonly bindClose: EventPlanningBindClose,
  ) {}

  /** `GET` — the hub's binding (null while unlinked) and its health. */
  async status(guildId: number): Promise<HubForumDiscordStatus> {
    const row = await findBinding(this.db, guildId);
    if (!row) return { binding: null };
    const hubs = await listForumBindings(this.db, row.forum.id);
    const online = this.gateway.guildId() !== null;
    const info = online ? this.gateway.cachedForum(row.forum.channelId) : null;
    const tagId = row.binding.tagId;
    return {
      binding: {
        channelId: row.forum.channelId,
        channelName: info?.name ?? '',
        managed: row.forum.managed,
        shared: hubs.length > 1,
        sharedWith: Math.max(0, hubs.length - 1),
        tagName: info?.tags.find((t) => t.id === tagId)?.name ?? null,
        boundAt: row.binding.boundAt.toISOString(),
        health: healthOf(online, info),
        missingPermissions: info?.missing ?? [],
      },
    };
  }

  /** `GET channels` — public forums the hub may bind (see `channelOptions`). */
  async channels(): Promise<HubForumDiscordChannelOptions> {
    return channelOptions(this.db, this.gateway, this.requireOnline());
  }

  /** `GET preflight` — bot online, missing perms, the shared option. */
  preflight(guildId: number): Promise<HubForumDiscordPreflight> {
    return preflight(this.db, this.gateway, guildId);
  }

  /** Bind the hub (create a forum or join an existing one) and wait. */
  async bind(
    actor: GuildActor,
    guildId: number,
    body: unknown,
  ): Promise<HubForumDiscordStatus> {
    const prepared = await this.precheck(guildId, body);
    return this.bindPrepared(actor, guildId, prepared);
  }

  /** ROK-2432 — the refusals checkable before any Discord call (400/409/503). */
  async precheck(guildId: number, body: unknown): Promise<PreparedBind> {
    const input = parseBindBody(body);
    if (input.mode === 'create' && input.target !== 'shared' && input.name)
      forumChannelName(input.name); // 400 NAME_RESERVED before a 202
    if (await findBinding(this.db, guildId)) throw alreadyBound();
    return { input, discordGuildId: this.requireOnline() };
  }

  /** ROK-2432 — the slow half, under the per-Discord-guild bind lock. */
  async bindPrepared(
    actor: GuildActor,
    guildId: number,
    { input, discordGuildId }: PreparedBind,
    onStep: BindStepListener = noStep,
  ): Promise<HubForumDiscordStatus> {
    const status = await this.binds.run(discordGuildId, () => {
      onStep('forum'); // in the lock: no longer `queued`
      return this.bindLocked(actor, guildId, { input, discordGuildId }, onStep);
    });
    this.bindClose.kickSweep(); // ROK-2434: lock what the bind closed
    return status;
  }

  /** Codex P2: one bind per Discord guild at a time; rechecks inside. */
  private async bindLocked(
    actor: GuildActor,
    guildId: number,
    { input, discordGuildId }: PreparedBind,
    onStep: BindStepListener,
  ): Promise<HubForumDiscordStatus> {
    if (await findBinding(this.db, guildId)) throw alreadyBound();
    const { info, managed } = await this.target(discordGuildId, guildId, input);
    const forum = await upsertForum(this.db, {
      discordGuildId,
      channelId: info.id,
      managed,
    });
    onStep('tags');
    const tagId = await shareForumTags(this.db, this.gateway, {
      guildId,
      forum,
      info,
    });
    onStep('webhook');
    await this.ensureWebhookOrDiscard(forum, info.id, managed);
    onStep('saving');
    await this.insert(actor, guildId, forum.id, tagId);
    this.routes.invalidate(); // §5.4: inbound routing sees the new hub now
    this.planningForum.invalidate(); // ROK-2272 §3.2: candidates changed
    await this.bindClose.closeAfterBind(guildId); // ROK-2434: never throws
    // ROK-2258: tags + 👍, best-effort. Awaited under the bind lock (a 2nd
    // bind must not rewrite the tag list mid-run); bounded to the joining
    // hub's event posts, and already-tagged posts cost no write.
    onStep('posts');
    await this.decor.run(forum.id, info.id, guildId);
    return this.status(guildId);
  }

  /** `DELETE` — unlink; a bot-made forum goes only if asked AND unshared. */
  async unbind(guildId: number, deleteForum: boolean): Promise<void> {
    const row = await findBinding(this.db, guildId);
    if (!row) return;
    await deleteBinding(this.db, guildId);
    this.routes.invalidate(); // D9: an unbound hub stops syncing now
    this.planningForum.invalidate(); // ROK-2272 §3.2: candidates changed
    // Review M1: under the bind lock, so a bind that just picked this forum
    // lands (and keeps it) before the "nobody uses it" check runs.
    const { discordGuildId, id, channelId, managed } = row.forum;
    await this.binds.run(discordGuildId, async () => {
      if ((await listForumBindings(this.db, id)).length > 0) return;
      if (this.gateway.guildId() === null) return;
      if (!deleteForum || !managed) {
        // ROK-2296: every webhook reader (outbound, starter edits, inbound
        // echo check) goes through a binding, and planning posts are
        // bot-authored — so the last unbind frees the bot's webhooks, which
        // otherwise count toward the guild's 1000 cap even after the
        // channel is deleted. Best-effort inside the gateway.
        await this.gateway.deleteOwnWebhooks(channelId);
        return;
      }
      await this.gateway.deleteForum(channelId);
      await deleteForumRow(this.db, id);
    });
  }

  /** R9: one webhook per forum; store its id (OQ-9: never the token). */
  private async ensureWebhook(
    forum: { id: number; webhookId: string | null },
    channelId: string,
  ): Promise<void> {
    const webhookId = await this.gateway.ensureWebhook(
      channelId,
      forum.webhookId,
    );
    if (webhookId !== forum.webhookId)
      await updateForum(this.db, forum.id, { webhookId });
  }

  /**
   * ROK-2337 (Codex P2) — a webhook timeout on a forum THIS request created
   * (`managed`: create mode made it just now) deletes that channel and its
   * row before the 503, so a retry cannot stack unbound channels. Discord
   * drops the channel's webhooks with it, a late one included. An existing
   * or adopted forum is never touched. Best-effort: the 503 always surfaces.
   * ROK-2454: a refused channel delete keeps the row, which marks the surviving
   * channel as bot-made.
   */
  private async ensureWebhookOrDiscard(
    forum: { id: number; webhookId: string | null },
    channelId: string,
    createdHere: boolean,
  ): Promise<void> {
    try {
      await this.ensureWebhook(forum, channelId);
    } catch (err) {
      if (createdHere && err instanceof WebhookCreateTimeoutError) {
        if (await this.gateway.discardCreatedForum(channelId)) {
          await deleteForumRow(this.db, forum.id).catch((e: unknown) =>
            this.logger.warn(
              `Could not drop forum row ${forum.id}: ${e instanceof Error ? e.message : String(e)}`,
            ),
          );
        }
      }
      throw err;
    }
  }

  private async insert(
    actor: GuildActor,
    guildId: number,
    forumId: number,
    tagId: string | null,
  ): Promise<void> {
    const now = new Date();
    try {
      await insertBinding(this.db, {
        guildId,
        forumId,
        tagId,
        ackBy: actor.id,
        ackAt: now,
        boundAt: now,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyBound();
      throw err;
    }
  }

  private requireOnline(): string {
    const id = this.gateway.guildId();
    if (id === null) {
      throw forumDiscordError(
        503,
        'DISCORD_BOT_OFFLINE',
        'The Discord bot is offline.',
      );
    }
    return id;
  }

  /**
   * Q10(c) — the forum to bind: `existing` as picked; `create` + `shared`
   * joins the one `#event-planning` (made only when none exists); `create` +
   * `own` makes a forum named from the request or the hub.
   */
  private async target(
    discordGuildId: string,
    guildId: number,
    input: PutHubForumDiscordInput,
  ): Promise<{ info: ForumInfo; managed: boolean }> {
    if (input.mode === 'existing') {
      const id = input.channelId ?? '';
      return {
        info: await this.existingForum(discordGuildId, id),
        managed: false,
      };
    }
    if (input.target === 'shared') {
      const found = await findSharedForum(
        this.db,
        this.gateway,
        discordGuildId,
      );
      if (found) {
        const info = await this.existingForum(discordGuildId, found.id);
        return { info, managed: false };
      }
      return { info: await this.createForum(SHARED_NAME), managed: true };
    }
    const name =
      input.name !== undefined
        ? forumChannelName(input.name)
        : suggestedForumName((await hubName(this.db, guildId)) ?? 'Hub');
    return { info: await this.createForum(name), managed: true };
  }

  private async createForum(name: string): Promise<ForumInfo> {
    const missing = this.gateway.missingToCreate();
    if (missing.length > 0) throw missingPerms(missing);
    return this.gateway.createForum(name);
  }

  private async existingForum(
    discordGuildId: string,
    channelId: string,
  ): Promise<ForumInfo> {
    const info = await this.gateway.fetchForum(channelId);
    if (!info) {
      throw forumDiscordError(
        422,
        'FORUM_DISCORD_NOT_A_FORUM',
        'That channel is not a Discord forum the bot can see.',
      );
    }
    if ((await inUseChannelIds(this.db, discordGuildId)).has(info.id)) {
      throw forumDiscordError(
        409,
        'FORUM_DISCORD_CHANNEL_IN_USE',
        'That channel is already the LFG board or a hub mirror/media channel.',
      );
    }
    if (!info.isPublic) throw channelPrivate();
    if (info.missing.length > 0) throw missingPerms(info.missing);
    return info;
  }
}
