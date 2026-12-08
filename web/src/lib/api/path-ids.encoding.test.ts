/**
 * ROK-2424 (backlog L3352): string ids put into authenticated API paths go
 * through `encodePathSegment` (ROK-1845). A `?`/`#` stays inside its one
 * segment, and a value holding `/` (or a dot segment) is refused before any
 * request is sent, so it can never address a different route.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./fetch-api', () => ({ fetchApi: vi.fn(() => Promise.resolve({})) }));
vi.mock('../api-client', () => ({ fetchApi: vi.fn(() => Promise.resolve({})) }));

import { fetchApi } from './fetch-api';
import { fetchApi as clientFetchApi } from '../api-client';
import { getEventPlan, cancelEventPlan, getEventPlanPollResults, restartEventPlan } from './event-plans-api';
import { updateAvailability, deleteAvailability } from './availability-api';
import { updatePugSlot, deletePugSlot } from './discord-api';
import { updateCharacter, setMainCharacter, deleteCharacter } from './characters-api';
import { unlinkAddonCharacter } from '../../plugins/wow/hooks/use-unlink-addon-character';

const ODD = 'a?b#c';
const ENC = 'a%3Fb%23c';

type Call = readonly [string, (id: string) => Promise<unknown>, string];

const CASES: readonly Call[] = [
    ['getEventPlan', (id) => getEventPlan(id), `/event-plans/${ENC}`],
    ['cancelEventPlan', (id) => cancelEventPlan(id), `/event-plans/${ENC}/cancel`],
    ['getEventPlanPollResults', (id) => getEventPlanPollResults(id), `/event-plans/${ENC}/poll-results`],
    ['restartEventPlan', (id) => restartEventPlan(id), `/event-plans/${ENC}/restart`],
    ['updateAvailability', (id) => updateAvailability(id, {}), `/users/me/availability/${ENC}`],
    ['deleteAvailability', (id) => deleteAvailability(id), `/users/me/availability/${ENC}`],
    ['updatePugSlot', (id) => updatePugSlot(5, id, {}), `/events/5/pugs/${ENC}`],
    ['deletePugSlot', (id) => deletePugSlot(5, id), `/events/5/pugs/${ENC}`],
    ['updateCharacter', (id) => updateCharacter(id, {}), `/users/me/characters/${ENC}`],
    ['setMainCharacter', (id) => setMainCharacter(id), `/users/me/characters/${ENC}/set-main`],
    ['deleteCharacter', (id) => deleteCharacter(id), `/users/me/characters/${ENC}`],
    ['unlinkAddonCharacter', (id) => unlinkAddonCharacter(id), `/admin/plugins/wow/characters/${ENC}/unlink`],
];

function lastEndpoint(): unknown {
    const calls = [...vi.mocked(fetchApi).mock.calls, ...vi.mocked(clientFetchApi).mock.calls];
    return calls.at(-1)?.[0];
}

describe('string ids stay one path segment (ROK-2424)', () => {
    beforeEach(() => vi.clearAllMocks());

    it.each(CASES)('%s encodes the id', async (_name, call, expected) => {
        await call(ODD);
        expect(lastEndpoint(), 'a ? or # in the id must stay inside its segment').toBe(expected);
    });

    it.each(CASES)('%s refuses an id holding a slash without sending', async (_name, call) => {
        await expect(async () => call('a/../admin')).rejects.toThrow('Invalid path segment');
        expect(vi.mocked(fetchApi)).not.toHaveBeenCalled();
        expect(vi.mocked(clientFetchApi)).not.toHaveBeenCalled();
    });
});
