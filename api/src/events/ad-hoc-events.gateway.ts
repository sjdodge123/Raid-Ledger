import { Inject, Logger } from '@nestjs/common';
import { perfLog } from '../common/perf-logger';
import { JwtService } from '@nestjs/jwt';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import type * as schema from '../drizzle/schema';
import { socketAuthMiddleware } from '../auth/socket-auth.helpers';
import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayDisconnect,
  OnGatewayInit,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import type { AdHocParticipantDto } from '@raid-ledger/contract';
import { toViewerParticipants } from './ad-hoc-roster-projection.helpers';
import {
  isSubscribableEvent,
  parseSubscribeEventId,
  PendingSubscribes,
} from './ad-hoc-subscribe.helpers';

/**
 * WebSocket gateway for real-time ad-hoc event updates (ROK-293).
 *
 * Namespace: /ad-hoc
 * Events:
 * - roster:update — participant join/leave
 * - event:status — ad-hoc status change (live/grace_period/ended)
 * - event:endTimeExtended — end time was extended
 *
 * Auth: JWT from socket.handshake.auth.token, validated by a namespace
 * middleware BEFORE the socket connects, with the same session checks as
 * HTTP (`auth/socket-auth.helpers.ts`); a refused handshake never connects.
 * Note: Single-instance only for v1. Redis adapter is optional and documented.
 */
// CORS is decided per handshake by SocketCorsIoAdapter (cors/socket-cors.ts).
@WebSocketGateway({ namespace: '/ad-hoc' })
export class AdHocEventsGateway implements OnGatewayInit, OnGatewayDisconnect {
  private readonly logger = new Logger(AdHocEventsGateway.name);
  private readonly pending = new PendingSubscribes();

  constructor(
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
  ) {}

  @WebSocketServer()
  server!: Server;

  /**
   * JWT + the HTTP session checks (token version, ban, deactivation) as a
   * handshake middleware: a refused socket gets `next(err)` and never connects.
   */
  afterInit(server: Server): void {
    server.use(
      socketAuthMiddleware({
        jwtService: this.jwtService,
        db: this.db,
        logger: this.logger,
      }),
    );
  }

  handleDisconnect(client: Socket): void {
    this.logger.debug(`Client ${client.id} disconnected`);
  }

  /**
   * Client subscribes to updates for a specific event. ROK-2449: the join
   * runs the REST event read's check first (`ad-hoc-subscribe.helpers.ts`);
   * a malformed, unknown or unreadable id is ignored the same way, so a
   * refusal is no existence oracle. The join waits on that lookup, so it is
   * dropped when the socket disconnected, or unsubscribed from (or
   * re-subscribed to) the same event, while the lookup ran.
   */
  @SubscribeMessage('subscribe')
  async handleSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: unknown,
  ): Promise<void> {
    const eventId = parseSubscribeEventId(data);
    if (eventId === null) return this.refuseSubscribe(client);
    const token = this.pending.start(client, eventId);
    const allowed = await isSubscribableEvent(this.db, eventId, this.logger);
    const current = this.pending.settle(client, eventId, token);
    if (!allowed) return this.refuseSubscribe(client);
    if (!current || !client.connected) {
      this.logger.debug(`Client ${client.id} subscribe superseded`);
      return;
    }
    await client.join(`event:${eventId}`);
    this.logger.debug(`Client ${client.id} subscribed to event ${eventId}`);
  }

  private refuseSubscribe(client: Socket): void {
    this.logger.debug(`Client ${client.id} subscribe refused`);
  }

  /**
   * Client unsubscribes from event updates; also cancels a subscribe to the
   * same event whose lookup is still running.
   */
  @SubscribeMessage('unsubscribe')
  handleUnsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: unknown,
  ): void {
    const eventId = parseSubscribeEventId(data);
    if (eventId === null) return;
    this.pending.cancel(client, eventId);
    void client.leave(`event:${eventId}`);
  }

  /**
   * Emit a roster update to all clients watching a specific event.
   * ROK-2323: any signed-in socket may join the room of an existing event
   * (ROK-2449 — the same rule as `GET /events/:id`), so the broadcast is
   * always the viewer projection (no Discord / Steam / platform ids). The
   * web refetches the REST roster on this event for its per-viewer detail.
   */
  emitRosterUpdate(
    eventId: number,
    participants: AdHocParticipantDto[],
    activeCount: number,
  ): void {
    const start = performance.now();
    this.server.to(`event:${eventId}`).emit('roster:update', {
      eventId,
      participants: toViewerParticipants(participants),
      activeCount,
    });
    perfLog('WS', 'roster:update', performance.now() - start, {
      eventId,
      activeCount,
    });
  }

  /**
   * Emit an event status change.
   */
  emitStatusChange(
    eventId: number,
    status: 'live' | 'grace_period' | 'ended',
  ): void {
    const start = performance.now();
    this.server.to(`event:${eventId}`).emit('event:status', {
      eventId,
      status,
    });
    perfLog('WS', 'event:status', performance.now() - start, { eventId });
  }

  /**
   * Emit end time extension.
   */
  emitEndTimeExtended(eventId: number, newEndTime: string): void {
    const start = performance.now();
    this.server.to(`event:${eventId}`).emit('event:endTimeExtended', {
      eventId,
      newEndTime,
    });
    perfLog('WS', 'event:endTimeExtended', performance.now() - start, {
      eventId,
    });
  }
}
