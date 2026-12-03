/**
 * ROK-2374 — the `/lfg` dungeon autocomplete answers "Pick a game first" when
 * the `game` option is blank or names no visible game (an empty list read as
 * "dungeon search never works"), and `/lfg` refuses that sentinel if it is
 * ever submitted: one ephemeral reply, nothing read, nothing posted.
 */
import {
  createDrizzleMock,
  type MockDb,
} from '../../common/testing/drizzle-mock';
import { catalogueChoices } from './lfg-command-join.helpers';
import {
  LFG_ANY_DUNGEON_VALUE,
  LFG_DUNGEON_OPTION,
  LFG_PICK_GAME_FIRST_REPLY,
  LFG_PICK_GAME_FIRST_VALUE,
} from './lfg-dungeon.helpers';
import { LfgCommand } from './lfg.command';

const HINT = { name: 'Pick a game first', value: LFG_PICK_GAME_FIRST_VALUE };
const CATALOGUE = [
  { key: 'dungeon:1', label: 'Deadmines', kind: 'dungeon', size: 5 },
  { key: 'raid:3', label: 'Molten Core', kind: 'raid', size: 40 },
];

let db: MockDb;
let registry: { getAdapter: jest.Mock };

beforeEach(() => {
  db = createDrizzleMock();
  registry = {
    getAdapter: jest.fn().mockReturnValue({
      listGroups: jest.fn().mockResolvedValue(CATALOGUE),
    }),
  };
});

function choices(game: string | null, typed: string) {
  return catalogueChoices(db as never, registry as never, game, typed);
}

describe('catalogueChoices (ROK-2374)', () => {
  it('answers the one "Pick a game first" hint when game is blank', async () => {
    expect(await choices(null, '')).toEqual([HINT]);
    expect(await choices('', 'dead')).toEqual([HINT]);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('answers the hint when game names no visible game', async () => {
    db.limit.mockResolvedValue([]);
    expect(await choices('No Such Game', '')).toEqual([HINT]);
  });

  it('lists the game catalogue, Any dungeon first, once a game resolves', async () => {
    db.limit.mockResolvedValueOnce([{ id: 42, slug: 'wow-classic' }]);
    expect(await choices('WoW Classic', '')).toEqual([
      { name: 'Any dungeon', value: LFG_ANY_DUNGEON_VALUE },
      { name: 'Deadmines', value: 'dungeon:1' },
      { name: 'Molten Core (raid)', value: 'raid:3' },
    ]);
  });

  it('filters the catalogue by the typed text', async () => {
    db.limit.mockResolvedValueOnce([{ id: 42, slug: 'wow-classic' }]);
    expect(await choices('WoW Classic', 'molt')).toEqual([
      { name: 'Molten Core (raid)', value: 'raid:3' },
    ]);
  });

  it('still answers nothing for a resolved game that has no catalogue', async () => {
    db.limit.mockResolvedValueOnce([{ id: 7, slug: 'valheim' }]);
    registry.getAdapter.mockReturnValue(null);
    expect(await choices('Valheim', '')).toEqual([]);
  });
});

describe('/lfg submitted with the pick-a-game-first sentinel (ROK-2374)', () => {
  it('replies ephemerally and posts nothing', async () => {
    const lfgService = { createIntent: jest.fn() };
    const command = new LfgCommand(
      db as never,
      lfgService as never,
      {} as never,
      registry as never,
    );
    const values: Record<string, string | null> = {
      game: null,
      [LFG_DUNGEON_OPTION]: LFG_PICK_GAME_FIRST_VALUE,
    };
    const deferReply = jest.fn().mockResolvedValue(undefined);
    const editReply = jest.fn().mockResolvedValue(undefined);
    await command.handleInteraction({
      user: { id: 'discord-1' },
      options: { getString: (name: string) => values[name] ?? null },
      deferReply,
      editReply,
    } as never);

    expect(deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(editReply.mock.calls).toEqual([[LFG_PICK_GAME_FIRST_REPLY]]);
    expect(LFG_PICK_GAME_FIRST_REPLY).toBe(
      'Pick a game in `game:` first, then choose a dungeon.',
    );
    expect(db.select).not.toHaveBeenCalled();
    expect(lfgService.createIntent).not.toHaveBeenCalled();
  });
});
