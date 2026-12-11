/**
 * ROK-2450 (Codex P2 round b): every BlizzardService fetch that resolves the
 * Forever namespace must wait for an in-flight activation prefix load, not
 * build its URL from the default prefix while the load is still running.
 */
import { BlizzardService } from './blizzard.service';
import {
  FOREVER_NAMESPACE_ALIAS,
  loadForeverNamespacePrefixOnce,
  setForeverNamespacePrefix,
} from './forever-namespace.resolver';

const LOADED = 'loadedptr';

type Call = (s: BlizzardService) => Promise<unknown>;

const FETCHES: Array<[string, Call]> = [
  ['guild roster', (s) => s.fetchForeverGuildRoster('my-guild', 'us')],
  ['guild summary', (s) => s.fetchForeverGuildSummary('my-guild', 'us')],
  [
    'character quests',
    (s) => s.fetchCharacterQuests('Thrall', null, 'us', FOREVER_NAMESPACE_ALIAS),
  ],
  [
    'character profile',
    (s) =>
      s.fetchCharacterProfile('Thrall', null, 'us', FOREVER_NAMESPACE_ALIAS),
  ],
];

let fetchSpy: jest.SpyInstance;

beforeEach(() => {
  fetchSpy = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(new Response('{}', { status: 404 }));
});

afterEach(() => {
  fetchSpy.mockRestore();
  setForeverNamespacePrefix(null);
});

describe('BlizzardService — Forever fetches await the prefix load (ROK-2450)', () => {
  it.each(FETCHES)(
    '%s started mid-load uses the loaded prefix',
    async (_label, call) => {
      let finishLoad: () => void = () => undefined;
      const gate = new Promise<void>((r) => (finishLoad = r));
      const load = loadForeverNamespacePrefixOnce(() =>
        gate.then(() => setForeverNamespacePrefix(LOADED)),
      );
      const getAccessToken = jest.fn().mockResolvedValue('tok');
      const service = new BlizzardService({ getAccessToken } as never);

      const pending = call(service).catch(() => undefined);
      finishLoad();
      await Promise.all([load, pending]);

      const url = String(fetchSpy.mock.calls[0]?.[0]);
      expect(url).toContain(`namespace=profile-${LOADED}-us`);
    },
    2000,
  );
});
