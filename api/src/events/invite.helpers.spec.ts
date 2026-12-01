/**
 * ROK-1627 — the post-claim DM omits the event link when no client URL is
 * configured, rather than printing a localhost one.
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import { EXTENSION_POINTS } from '../plugins/plugin-host/extension-points';
import {
  assertClaimerIsInvitee,
  buildPostClaimDm,
  resolveGameInfo,
} from './invite.helpers';

describe('buildPostClaimDm', () => {
  it('includes the event link when a client URL is configured', () => {
    const message = buildPostClaimDm(
      'Mythic Raid Night',
      42,
      'https://raid.example.com',
    );
    expect(message).toContain('You have joined **Mythic Raid Night**!');
    expect(message).toContain(
      'View the event: https://raid.example.com/events/42',
    );
  });

  it('omits the link line entirely when no client URL is configured', () => {
    const message = buildPostClaimDm('Mythic Raid Night', 42, null);
    expect(message).toBe('You have joined **Mythic Raid Night**!');
    expect(message).not.toContain('View the event');
    expect(message).not.toContain('localhost');
  });
});

describe('assertClaimerIsInvitee (ROK-1825)', () => {
  it('rejects a claimer who is not the Discord user the slot was made for', () => {
    expect(() =>
      assertClaimerIsInvitee({ discordUserId: '555' }, 'local:x@test.local'),
    ).toThrow('This invite is reserved for another player');
    expect(() =>
      assertClaimerIsInvitee({ discordUserId: '555' }, null),
    ).toThrow('This invite is reserved for another player');
  });

  it('allows the invitee, and anyone when the slot names no Discord user', () => {
    expect(() =>
      assertClaimerIsInvitee({ discordUserId: '555' }, '555'),
    ).not.toThrow();
    expect(() =>
      assertClaimerIsInvitee({ discordUserId: null }, 'local:a'),
    ).not.toThrow();
  });
});

describe('resolveGameInfo — character import offer (ROK-2333)', () => {
  const event = { gameId: 5 };
  const gameRow = {
    id: 5,
    name: 'World of Warcraft',
    coverUrl: null,
    hasRoles: true,
    slug: 'world-of-warcraft',
  };
  let mockDb: MockDb;
  let db: PostgresJsDatabase<typeof schema>;

  beforeEach(() => {
    mockDb = createDrizzleMock();
    db = mockDb as unknown as PostgresJsDatabase<typeof schema>;
  });

  const lookup = (adapter: object | undefined) => ({
    getAdapter: jest.fn().mockReturnValue(adapter),
  });

  it('offers the import with hints when a character-sync adapter is live', async () => {
    mockDb.limit
      .mockResolvedValueOnce([gameRow])
      .mockResolvedValueOnce([{ realm: 'Stormrage' }])
      .mockResolvedValueOnce([{ apiNamespacePrefix: 'classic1x' }]);
    const registry = lookup({});
    const game = await resolveGameInfo(db, registry, event, 9);
    expect(registry.getAdapter).toHaveBeenCalledWith(
      EXTENSION_POINTS.CHARACTER_SYNC,
      'world-of-warcraft',
    );
    expect(game).toMatchObject({
      isBlizzardGame: true,
      inviterRealm: 'Stormrage',
      gameVariant: 'classic1x',
    });
  });

  it('falls through to the role picker when no adapter is live (plugin off)', async () => {
    mockDb.limit.mockResolvedValueOnce([gameRow]);
    const game = await resolveGameInfo(db, lookup(undefined), event, 9);
    expect(game).toMatchObject({
      isBlizzardGame: false,
      inviterRealm: null,
      gameVariant: null,
    });
    expect(mockDb.limit).toHaveBeenCalledTimes(1);
  });

  it('returns null for an event with no game, without a registry lookup', async () => {
    const registry = lookup({});
    const noGame = { gameId: null };
    expect(await resolveGameInfo(db, registry, noGame, 9)).toBeNull();
    expect(registry.getAdapter).not.toHaveBeenCalled();
  });
});
