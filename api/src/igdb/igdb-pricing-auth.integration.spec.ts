/**
 * ROK-2398 — game pricing and stream routes are for signed-in users only.
 *
 * `GET /games/pricing/batch`, `GET /games/:id/pricing` and
 * `GET /games/:id/streams` can reach ITAD/Twitch or enqueue a price-sync job.
 * They used to take no guard at all; an anonymous caller now gets a 401 and a
 * signed-in caller keeps the 200. ITAD is spied at the service boundary so
 * nothing reaches a network; Postgres, the guards and the controller are real.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import { ItadPriceService } from '../itad/itad-price.service';

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await getTestApp();
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

afterEach(async () => {
  jest.restoreAllMocks();
  testApp.seed = await truncateAllTables(testApp.db);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

function spyItad(): void {
  const itad = testApp.app.get(ItadPriceService);
  jest.spyOn(itad, 'getOverview').mockResolvedValue(null);
  jest.spyOn(itad, 'getOverviewBatch').mockResolvedValue([]);
}

function routes(): Array<[string, string]> {
  const id = testApp.seed.game.id;
  return [
    ['pricing batch', `/games/pricing/batch?ids=${id}`],
    ['game pricing', `/games/${id}/pricing`],
    ['game streams', `/games/${id}/streams`],
  ];
}

describe('ROK-2398 pricing/streams routes — signed-in only', () => {
  it('answers 401 to an anonymous caller on every route', async () => {
    spyItad();
    const statuses: Record<string, number> = {};
    for (const [name, path] of routes()) {
      statuses[name] = (await testApp.request.get(path)).status;
    }
    expect(statuses).toEqual({
      'pricing batch': 401,
      'game pricing': 401,
      'game streams': 401,
    });
  });

  it('answers 200 to a signed-in caller on every route', async () => {
    spyItad();
    const statuses: Record<string, number> = {};
    for (const [name, path] of routes()) {
      const res = await testApp.request
        .get(path)
        .set('Authorization', `Bearer ${adminToken}`);
      statuses[name] = res.status;
    }
    expect(statuses).toEqual({
      'pricing batch': 200,
      'game pricing': 200,
      'game streams': 200,
    });
  });
});
