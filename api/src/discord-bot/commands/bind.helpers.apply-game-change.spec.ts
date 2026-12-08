import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { ChatInputCommandInteraction } from 'discord.js';
import { applyEventChanges, applyGameChange } from './bind.helpers';
import {
  createDrizzleMock,
  type MockDb,
} from '../../common/testing/drizzle-mock';
import type * as schema from '../../drizzle/schema';

/**
 * TECH-DEBT L2836: `/bind event:… game:…` must refuse a game change that would
 * leave a guild tag on another game — the same rule the web/API path enforces
 * (`EventGuildTagService.assertUpdate` → GUILD_GAME_MISMATCH).
 */
const EVENT_ID = 42;
const CURRENT_GAME = 7;
const OTHER_GAME = { id: 9, name: 'Valheim' };

let mockDb: MockDb;
const db = () => mockDb as unknown as PostgresJsDatabase<typeof schema>;

const VISIBLE = { hidden: false, banned: false };

/** Queue the game lookup, the event's guild-tag row, then the game's flags. */
function seed(
  tag: { guildId: number | null; gameId: number | null },
  flags: { hidden: boolean; banned: boolean } = VISIBLE,
) {
  mockDb.limit
    .mockResolvedValueOnce([OTHER_GAME])
    .mockResolvedValueOnce([tag])
    .mockResolvedValueOnce([{ name: OTHER_GAME.name, ...flags }]);
}
function seedNone(tag: { guildId: number | null; gameId: number | null }) {
  mockDb.limit.mockResolvedValueOnce([tag]);
}

beforeEach(() => {
  mockDb = createDrizzleMock();
});

describe('applyGameChange guild-tag rule (L2836)', () => {
  it('refuses moving a guild-tagged event to another game, without writing', async () => {
    seed({ guildId: 3, gameId: CURRENT_GAME });
    const result = await applyGameChange(db(), EVENT_ID, 'Valheim');
    expect(result).toEqual({
      error: expect.stringMatching(/tagged to a guild/),
    });
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it('refuses setting a guild-tagged event to General, without writing', async () => {
    seedNone({ guildId: 3, gameId: CURRENT_GAME });
    const result = await applyGameChange(db(), EVENT_ID, 'none');
    expect(result).toEqual({
      error: expect.stringMatching(/tagged to a guild/),
    });
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it('writes when a guild-tagged event keeps its current game', async () => {
    seed({ guildId: 3, gameId: OTHER_GAME.id });
    const result = await applyGameChange(db(), EVENT_ID, 'Valheim');
    expect(result).toEqual({ change: 'Game reassigned to **Valheim**' });
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ gameId: OTHER_GAME.id }),
    );
  });

  it('writes a game change on an untagged event', async () => {
    seed({ guildId: null, gameId: CURRENT_GAME });
    const result = await applyGameChange(db(), EVENT_ID, 'Valheim');
    expect(result).toEqual({ change: 'Game reassigned to **Valheim**' });
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ gameId: OTHER_GAME.id }),
    );
  });

  it('writes General on an untagged event', async () => {
    seedNone({ guildId: null, gameId: CURRENT_GAME });
    const result = await applyGameChange(db(), EVENT_ID, 'general');
    expect(result).toEqual({ change: 'Game removed (set to General)' });
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ gameId: null }),
    );
  });
});

describe('applyGameChange hidden/banned rule (ROK-2431)', () => {
  it.each([
    ['hidden', { hidden: true, banned: false }],
    ['banned', { hidden: false, banned: true }],
  ])(
    'ROK-2431: refuses moving an event to a %s game, without writing',
    async (_l, flags) => {
      seed({ guildId: null, gameId: CURRENT_GAME });
      mockDb.limit.mockResolvedValueOnce([{ name: 'Valheim', ...flags }]);
      const result = await applyGameChange(db(), EVENT_ID, 'Valheim');
      expect(result).toEqual({
        error:
          '"Valheim" is hidden or banned by an admin, so events can\'t use it. Pick another game.',
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    },
  );

  it('ROK-2431: an event already on a hidden game may keep it', async () => {
    seed(
      { guildId: null, gameId: OTHER_GAME.id },
      { hidden: true, banned: false },
    );
    const result = await applyGameChange(db(), EVENT_ID, 'Valheim');
    expect(result).toEqual({ change: 'Game reassigned to **Valheim**' });
  });

  it('still reports an unknown game before checking the tag', async () => {
    mockDb.limit.mockResolvedValueOnce([]);
    const result = await applyGameChange(db(), EVENT_ID, 'Nope');
    expect(result).toEqual({ error: 'Game "Nope" not found.' });
    expect(mockDb.update).not.toHaveBeenCalled();
  });
});

const channel = { id: 'ch-1', name: 'raids' } as unknown as Parameters<
  typeof applyEventChanges
>[2];

describe('applyEventChanges is all-or-nothing (TD batch 4 MINOR 1)', () => {
  let editReply: jest.Mock;
  const interaction = () =>
    ({ editReply }) as unknown as ChatInputCommandInteraction;

  beforeEach(() => {
    editReply = jest.fn().mockResolvedValue(undefined);
  });

  it('writes no channel override when the guild tag refuses the game change', async () => {
    seed({ guildId: 3, gameId: CURRENT_GAME });
    const result = await applyEventChanges(
      db(),
      EVENT_ID,
      channel,
      'Valheim',
      interaction(),
    );
    expect(result).toBeNull();
    expect(editReply).toHaveBeenCalledWith(
      expect.stringMatching(/tagged to a guild/),
    );
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it('writes the channel override on a channel-only bind', async () => {
    const result = await applyEventChanges(
      db(),
      EVENT_ID,
      channel,
      null,
      interaction(),
    );
    expect(result).toEqual(['Notification channel set to **#raids**']);
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ notificationChannelOverride: 'ch-1' }),
    );
    expect(editReply).not.toHaveBeenCalled();
  });

  it('writes both on a valid combined channel + game bind', async () => {
    seed({ guildId: null, gameId: CURRENT_GAME });
    const result = await applyEventChanges(
      db(),
      EVENT_ID,
      channel,
      'Valheim',
      interaction(),
    );
    expect(result).toEqual([
      'Notification channel set to **#raids**',
      'Game reassigned to **Valheim**',
    ]);
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ notificationChannelOverride: 'ch-1' }),
    );
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ gameId: OTHER_GAME.id }),
    );
    expect(editReply).not.toHaveBeenCalled();
  });
});
