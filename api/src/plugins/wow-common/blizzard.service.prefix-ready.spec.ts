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

const NAME = 'Thrall Doomhammer'; // Forever names are two-part
const F = FOREVER_NAMESPACE_ALIAS;

const FETCHES: Array<[string, Call]> = [
  ['guild roster', (s) => s.fetchForeverGuildRoster('my-guild', 'us')],
  ['guild summary', (s) => s.fetchForeverGuildSummary('my-guild', 'us')],
  ['profile', (s) => s.fetchCharacterProfile(NAME, null, 'us', F)],
  ['equipment', (s) => s.fetchCharacterEquipment(NAME, null, 'us', F)],
  ['professions', (s) => s.fetchCharacterProfessions(NAME, null, 'us', F)],
  ['quests', (s) => s.fetchCharacterQuests(NAME, null, 'us', F)],
  [
    'specializations',
    (s) => s.fetchCharacterSpecializations(NAME, null, 'us', 'Warrior', F),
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
      // Let every microtask settle first: an ungated fetch has built its URL.
      await new Promise((r) => setImmediate(r));
      finishLoad();
      await Promise.all([load, pending]);

      const url = String(fetchSpy.mock.calls[0]?.[0]);
      expect(url).toContain(`namespace=profile-${LOADED}-us`);
    },
    2000,
  );
});
