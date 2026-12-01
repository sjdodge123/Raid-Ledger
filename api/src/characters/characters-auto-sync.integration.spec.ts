/**
 * ROK-2383 #44 — the hourly auto-sync against a real database: a changed row
 * is written, an unchanged row with a fresh stamp is not rewritten (the jsonb
 * round-trip through Postgres must compare equal), and an unchanged row with
 * a day-old `last_synced_at` gets a stamp-only heartbeat. Only the Blizzard
 * boundary (BlizzardService) is stubbed.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import { nonEmpty } from '../common/testing/narrow';
import * as schema from '../drizzle/schema';
import { CharactersService } from './characters.service';
import { BlizzardService } from '../plugins/wow-common/blizzard.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Professions payload with nested arrays; `syncedAt` differs per fetch. */
function professions(syncedAt: string) {
  return {
    primary: [
      {
        id: 197,
        name: 'Tailoring',
        slug: 'tailoring',
        skillLevel: 450,
        maxSkillLevel: 450,
        tiers: [
          { id: 2823, name: 'Tier', skillLevel: 100, maxSkillLevel: 100 },
        ],
      },
    ],
    secondary: [],
    syncedAt,
  };
}

async function ensureWowGame(testApp: TestApp): Promise<number> {
  const [existing] = await testApp.db
    .select()
    .from(schema.games)
    .where(eq(schema.games.slug, 'world-of-warcraft'))
    .limit(1);
  if (existing) return existing.id;
  const [game] = nonEmpty(
    await testApp.db
      .insert(schema.games)
      .values({ name: 'World of Warcraft', slug: 'world-of-warcraft' })
      .returning(),
    'game',
  );
  return game.id;
}

async function insertRetailCharacter(testApp: TestApp): Promise<string> {
  const gameId = await ensureWowGame(testApp);
  const [user] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: 'local:autosync', username: 'autosync' })
      .returning(),
    'user',
  );
  const [char] = nonEmpty(
    await testApp.db
      .insert(schema.characters)
      .values({
        userId: user.id,
        gameId,
        name: 'Syncwatch',
        realm: 'area-52',
        class: 'Mage',
        isMain: true,
        region: 'us',
        gameVariant: 'retail',
        level: 70,
      })
      .returning(),
    'character',
  );
  return char.id;
}

/** Stub every Blizzard call the sync makes; each fetch carries a new stamp. */
function stubBlizzard(blizzard: BlizzardService): void {
  jest.spyOn(blizzard, 'fetchCharacterProfile').mockResolvedValue({
    name: 'Syncwatch',
    realm: 'area-52',
    class: 'Mage',
    spec: 'Frost',
    role: 'dps',
    level: 80,
    race: 'Gnome',
    faction: 'alliance',
    itemLevel: 480,
    avatarUrl: null,
    renderUrl: null,
    profileUrl: null,
    externalId: null,
    rulesetRaw: null,
  });
  jest
    .spyOn(blizzard, 'fetchCharacterSpecializations')
    .mockResolvedValue({ spec: 'Frost', role: 'dps', talents: null });
  jest.spyOn(blizzard, 'fetchCharacterEquipment').mockImplementation(() =>
    Promise.resolve({
      equippedItemLevel: 480,
      items: [],
      syncedAt: new Date().toISOString(),
    }),
  );
  jest
    .spyOn(blizzard, 'fetchCharacterProfessions')
    .mockImplementation(() =>
      Promise.resolve(professions(new Date().toISOString())),
    );
  jest.spyOn(blizzard, 'fetchCharacterQuests').mockResolvedValue(null);
}

describe('Hourly character auto-sync writes (ROK-2383 integration)', () => {
  let testApp: TestApp;
  let service: CharactersService;

  const reload = async (id: string) =>
    nonEmpty(
      await testApp.db
        .select()
        .from(schema.characters)
        .where(eq(schema.characters.id, id)),
      'reloaded character',
    )[0];

  beforeAll(async () => {
    testApp = await getTestApp();
    service = testApp.app.get(CharactersService);
  });

  beforeEach(async () => {
    testApp.seed = await truncateAllTables(testApp.db);
    stubBlizzard(testApp.app.get(BlizzardService));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('writes a changed row, then leaves the unchanged row untouched', async () => {
    const id = await insertRetailCharacter(testApp);
    expect(await service.syncAllCharacters()).toEqual({ synced: 1, failed: 0 });
    const first = await reload(id);
    expect(first.level).toBe(80);
    expect(first.lastSyncedAt).not.toBeNull();

    expect(await service.syncAllCharacters()).toEqual({ synced: 1, failed: 0 });
    const second = await reload(id);
    expect(second.updatedAt.toISOString()).toBe(first.updatedAt.toISOString());
    expect(second.lastSyncedAt?.toISOString()).toBe(
      first.lastSyncedAt?.toISOString(),
    );
    expect(second.equipment).toEqual(first.equipment);
    expect(second.armoryProfessions).toEqual(first.armoryProfessions);
  });

  it('gives an unchanged row with a day-old stamp a stamp-only heartbeat', async () => {
    const id = await insertRetailCharacter(testApp);
    await service.syncAllCharacters();
    const synced = await reload(id);
    const dayOld = new Date(Date.now() - DAY_MS);
    await testApp.db
      .update(schema.characters)
      .set({ lastSyncedAt: dayOld, updatedAt: dayOld })
      .where(eq(schema.characters.id, id));

    const before = Date.now();
    expect(await service.syncAllCharacters()).toEqual({ synced: 1, failed: 0 });
    const after = await reload(id);
    expect(after.lastSyncedAt?.getTime()).toBeGreaterThanOrEqual(
      before - 60_000,
    );
    expect(after.updatedAt.getTime()).toBeGreaterThanOrEqual(before - 60_000);
    // Stamp-only: the jsonb payloads keep the first sync's fetch stamps.
    expect(after.equipment).toEqual(synced.equipment);
    expect(after.armoryProfessions).toEqual(synced.armoryProfessions);
  });
});
