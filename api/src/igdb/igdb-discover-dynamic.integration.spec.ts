/**
 * Integration test for the dynamic-row merge in `GET /games/discover` (ROK-567).
 * Confirms that approved + non-expired `discovery_category_suggestions` rows
 * appear alongside the existing static rows in the discover response.
 */
import { sql } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { nonEmpty } from '../common/testing/narrow';
import { PluginRegistryService } from '../plugins/plugin-host/plugin-registry.service';

describe('GET /games/discover dynamic rows (ROK-567)', () => {
  let testApp: TestApp;

  /** The rows are AI plugin data (ROK-2426): install, then flip `ai`. */
  async function setAiActive(on: boolean): Promise<void> {
    const registry = testApp.app.get(PluginRegistryService);
    await registry.ensureInstalled('ai');
    if (on) await registry.activate('ai');
    else await registry.deactivate('ai');
  }

  async function discoverCategories(): Promise<string[]> {
    const res = await testApp.request.get('/games/discover');
    expect(res.status).toBe(200);
    return (res.body as { rows: Array<{ category: string }> }).rows.map(
      (r) => r.category,
    );
  }

  beforeAll(async () => {
    testApp = await getTestApp();
  });

  beforeEach(async () => {
    await setAiActive(true);
  });

  afterEach(async () => {
    // Off BEFORE the truncate drops the plugins row, so the registry's cache
    // ends where boot leaves it (AI not active) for the next spec file.
    await setAiActive(false);
    testApp.seed = await truncateAllTables(testApp.db);
  });

  async function seedGameWithVector(
    name: string,
    vector: number[],
  ): Promise<number> {
    const [game] = nonEmpty(
      await testApp.db
        .insert(schema.games)
        .values({ name, slug: name.toLowerCase().replace(/\s+/g, '-') })
        .returning(),
      'game',
    );
    await testApp.db.execute(sql`
      INSERT INTO game_taste_vectors (game_id, vector, dimensions, confidence, signal_hash)
      VALUES (
        ${game.id},
        ${`[${vector.join(',')}]`}::vector,
        '{}'::jsonb,
        0.9,
        ${`h-${game.id}`}
      )
    `);
    return game.id;
  }

  it('includes an approved dynamic row alongside static rows', async () => {
    const gameId = await seedGameWithVector(
      'Dynamic Candidate',
      [1, 0, 0, 0, 0, 0, 0],
    );
    const [sugg] = nonEmpty(
      await testApp.db
        .insert(schema.discoveryCategorySuggestions)
        .values({
          name: 'Dynamic Row Category',
          description: 'x',
          categoryType: 'trend',
          themeVector: [1, 0, 0, 0, 0, 0, 0],
          status: 'approved',
          populationStrategy: 'fixed',
          sortOrder: 2000,
          candidateGameIds: [gameId],
        })
        .returning({ id: schema.discoveryCategorySuggestions.id }),
      'sugg',
    );

    const res = await testApp.request.get('/games/discover');
    expect(res.status).toBe(200);
    const rows = (
      res.body as {
        rows: Array<{
          category: string;
          isDynamic?: boolean;
          suggestionId?: string;
        }>;
      }
    ).rows;
    const dynamicRow = rows.find((r) => r.category === 'Dynamic Row Category');
    expect(dynamicRow).toBeDefined();
    expect(dynamicRow?.isDynamic).toBe(true);
    expect(dynamicRow?.suggestionId).toBe(sugg.id);
  });

  it('omits expired approved rows from discover', async () => {
    const gameId = await seedGameWithVector('Stale', [1, 0, 0, 0, 0, 0, 0]);
    await testApp.db.insert(schema.discoveryCategorySuggestions).values({
      name: 'Expired Dynamic',
      description: 'x',
      categoryType: 'trend',
      themeVector: [1, 0, 0, 0, 0, 0, 0],
      status: 'approved',
      populationStrategy: 'fixed',
      candidateGameIds: [gameId],
      expiresAt: new Date(Date.now() - 10_000),
    });
    const res = await testApp.request.get('/games/discover');
    expect(res.status).toBe(200);
    const rows = (res.body as { rows: Array<{ category: string }> }).rows;
    expect(rows.find((r) => r.category === 'Expired Dynamic')).toBeUndefined();
  });

  it('hides an approved row while the AI plugin is off and shows it again on re-activation (ROK-2426)', async () => {
    const gameId = await seedGameWithVector('Toggle', [1, 0, 0, 0, 0, 0, 0]);
    await testApp.db.insert(schema.discoveryCategorySuggestions).values({
      name: 'AI Toggle Row',
      description: 'x',
      categoryType: 'trend',
      themeVector: [1, 0, 0, 0, 0, 0, 0],
      status: 'approved',
      populationStrategy: 'fixed',
      candidateGameIds: [gameId],
    });
    const onBefore = await discoverCategories();
    await setAiActive(false);
    const off = await discoverCategories();
    await setAiActive(true);
    const onAfter = await discoverCategories();
    expect({
      onBefore: onBefore.includes('AI Toggle Row'),
      off: off.includes('AI Toggle Row'),
      onAfter: onAfter.includes('AI Toggle Row'),
    }).toEqual({ onBefore: true, off: false, onAfter: true });
  });
});
