/**
 * TDB L3919 — `isGameNominatable` against a real DB. The unit specs mock the
 * select chain and ignore `.where`, so dropping `VISIBILITY_FILTER()` would
 * leave them green; this spec fails if a hidden or banned game is offered.
 * Spec-only: no bot behaviour changes.
 */
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import { truncateAllTables } from '../../common/testing/integration-helpers';
import * as schema from '../../drizzle/schema';
import { isGameNominatable } from './steam-link.listener.nomination-flow';

let testApp: TestApp;

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

/** Insert one games row with the given moderation flags; returns its id. */
async function makeGame(
  slug: string,
  flags: { hidden: boolean; banned: boolean },
): Promise<number> {
  const [row] = await testApp.db
    .insert(schema.games)
    .values({ name: `Nominatable ${slug}`, slug, ...flags })
    .returning({ id: schema.games.id });
  if (!row) throw new Error(`game insert returned no row for ${slug}`);
  return row.id;
}

describe('isGameNominatable (real DB, TDB L3919)', () => {
  it('is true for a visible game, false for a hidden one and false for a banned one', async () => {
    const visible = await makeGame('nom-visible', {
      hidden: false,
      banned: false,
    });
    const hidden = await makeGame('nom-hidden', {
      hidden: true,
      banned: false,
    });
    const banned = await makeGame('nom-banned', {
      hidden: false,
      banned: true,
    });
    expect({
      visible: await isGameNominatable(testApp.db, visible),
      hidden: await isGameNominatable(testApp.db, hidden),
      banned: await isGameNominatable(testApp.db, banned),
    }).toEqual({ visible: true, hidden: false, banned: false });
  });

  it('is false for a game id that does not exist', async () => {
    expect(await isGameNominatable(testApp.db, 2_000_000_000)).toBe(false);
  });
});
