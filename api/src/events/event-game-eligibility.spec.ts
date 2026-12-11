import { BadRequestException } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import {
  EVENT_GAME_UNAVAILABLE_CODE,
  assertEventGameChangeAllowed,
  eventGameUnavailableMessage,
  findGameChangeRefusal,
  isGameChangeRefused,
  newEventGameRefusal,
  type GameModeration,
} from './event-game-eligibility';

const ok: GameModeration = { name: 'Fine', hidden: false, banned: false };
const hidden: GameModeration = { name: 'Gone', hidden: true, banned: false };
const banned: GameModeration = { name: 'Nope', hidden: false, banned: true };

/** A db whose games lookup answers `rows`; counts the selects. */
function dbAnswering(rows: GameModeration[]) {
  const limit = jest.fn().mockResolvedValue(rows);
  const chain = { from: () => chain, where: () => chain, limit };
  const select = jest.fn(() => chain);
  const db = { select } as unknown as PostgresJsDatabase<typeof schema>;
  return { db, select };
}

describe('isGameChangeRefused (ROK-2431)', () => {
  it('refuses a move to a hidden game', () => {
    expect(isGameChangeRefused([1], 2, hidden)).toBe(true);
  });
  it('refuses a move to a banned game', () => {
    expect(isGameChangeRefused([null], 2, banned)).toBe(true);
  });
  it('allows an unchanged hidden game', () => {
    expect(isGameChangeRefused([2], 2, hidden)).toBe(false);
  });
  it('refuses when any series target would move onto it', () => {
    expect(isGameChangeRefused([2, 3], 2, hidden)).toBe(true);
  });
  it('allows a normal game and clearing the game', () => {
    expect(isGameChangeRefused([1], 2, ok)).toBe(false);
    expect(isGameChangeRefused([1], null, undefined)).toBe(false);
  });
});

describe('findGameChangeRefusal (ROK-2431)', () => {
  it('skips the lookup when the game is not changing', async () => {
    const { db, select } = dbAnswering([hidden]);
    expect(await findGameChangeRefusal(db, [2], 2)).toBeNull();
    expect(await findGameChangeRefusal(db, [2], undefined)).toBeNull();
    expect(select).not.toHaveBeenCalled();
  });
  it('names the game in the refusal', async () => {
    const { db } = dbAnswering([hidden]);
    expect(await findGameChangeRefusal(db, [1], 2)).toBe(
      eventGameUnavailableMessage('Gone'),
    );
  });
});

describe('assertEventGameChangeAllowed (ROK-2431)', () => {
  it('throws a 400 carrying EVENT_GAME_UNAVAILABLE', async () => {
    const { db } = dbAnswering([banned]);
    const err = await assertEventGameChangeAllowed(db, [1], 2).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({
      code: EVENT_GAME_UNAVAILABLE_CODE,
      message: eventGameUnavailableMessage('Nope'),
    });
  });
  it('passes a normal game', async () => {
    const { db } = dbAnswering([ok]);
    await expect(assertEventGameChangeAllowed(db, [1], 2)).resolves.toBe(
      undefined,
    );
  });
});

describe('newEventGameRefusal (ROK-2453)', () => {
  it.each([
    ['hidden', hidden],
    ['banned', banned],
  ])('refuses a %s game with the shared wording', (_label, game) => {
    expect(newEventGameRefusal(game)).toBe(
      eventGameUnavailableMessage(game.name),
    );
  });

  it('allows a visible game and no game', () => {
    expect(newEventGameRefusal(ok)).toBeNull();
    expect(newEventGameRefusal(null)).toBeNull();
  });
});
