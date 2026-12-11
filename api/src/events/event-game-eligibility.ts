/**
 * ROK-2431: an event's game may not be CHANGED to a hidden or banned game;
 * ROK-2453: nor may a user-started create use one (see below).
 * One rule shared by the web/API update paths (single + series) and the
 * Discord `/bind event` game change. An event that already sits on such a
 * game stays editable: only a move TO it is refused.
 */
import { BadRequestException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { isVisibleGame } from '../igdb/igdb-visibility.helpers';

/** Machine-readable code on the 400 body. */
export const EVENT_GAME_UNAVAILABLE_CODE = 'EVENT_GAME_UNAVAILABLE';

/** The refusal shown on the web and on `/bind event`. */
export function eventGameUnavailableMessage(gameName: string): string {
  return `"${gameName}" is hidden or banned by an admin, so events can't use it. Pick another game.`;
}

/** Moderation state of the target game, as read from `games`. */
export interface GameModeration {
  name: string;
  hidden: boolean;
  banned: boolean;
}

/**
 * Pure rule: refused when the next game is hidden/banned AND at least one
 * current game differs from it (a series target already on it is unchanged).
 */
export function isGameChangeRefused(
  currentGameIds: readonly (number | null)[],
  nextGameId: number | null,
  next: GameModeration | undefined,
): boolean {
  if (nextGameId === null || !next) return false;
  if (isVisibleGame(next)) return false;
  return currentGameIds.some((id) => id !== nextGameId);
}

/**
 * The refusal message when moving events from `currentGameIds` to
 * `nextGameId` is not allowed, else null. `undefined` = no game change asked.
 */
export async function findGameChangeRefusal(
  db: PostgresJsDatabase<typeof schema>,
  currentGameIds: readonly (number | null)[],
  nextGameId: number | null | undefined,
): Promise<string | null> {
  if (nextGameId === undefined || nextGameId === null) return null;
  if (currentGameIds.every((id) => id === nextGameId)) return null;
  const [next] = await db
    .select({
      name: schema.games.name,
      hidden: schema.games.hidden,
      banned: schema.games.banned,
    })
    .from(schema.games)
    .where(eq(schema.games.id, nextGameId))
    .limit(1);
  return isGameChangeRefused(currentGameIds, nextGameId, next)
    ? eventGameUnavailableMessage(next?.name ?? '')
    : null;
}

/** Throws the 400 `{ code: EVENT_GAME_UNAVAILABLE, message }` for a refusal. */
function throwIfRefused(message: string | null): void {
  if (!message) return;
  throw new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code: EVENT_GAME_UNAVAILABLE_CODE,
    message,
  });
}

/** API form: throws a 400 `{ code: EVENT_GAME_UNAVAILABLE, message }`. */
export async function assertEventGameChangeAllowed(
  db: PostgresJsDatabase<typeof schema>,
  currentGameIds: readonly (number | null)[],
  nextGameId: number | null | undefined,
): Promise<void> {
  throwIfRefused(await findGameChangeRefusal(db, currentGameIds, nextGameId));
}

/**
 * ROK-2453: a USER-started create (`POST /events` without an LFG lock-in,
 * Discord `/event create`) may not use a hidden or banned game — creating is
 * a change from "no game". Automated creates (LFG lock-in, event-plan
 * resolution, lineup scheduling, standalone-poll lock-in) never call this:
 * their game was chosen before it was hidden.
 */
export async function assertNewEventGameAllowed(
  db: PostgresJsDatabase<typeof schema>,
  gameId: number | null | undefined,
): Promise<void> {
  throwIfRefused(await findGameChangeRefusal(db, [null], gameId));
}

/** ROK-2453: the same rule on an already-loaded game row (`/event create`). */
export function newEventGameRefusal(
  game: GameModeration | null | undefined,
): string | null {
  return game && !isVisibleGame(game)
    ? eventGameUnavailableMessage(game.name)
    : null;
}
