/** ROK-1836 — the hub Characters tab: rows, owner chips, empty + error states, row navigation. */
import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes, useLocation } from 'react-router-dom';
import { server } from '../../../test/mocks/server';
import { renderWithProviders } from '../../../test/render-helpers';
import {
    VALHEIM_CHARACTERS_URL,
    valheimCharacterAssigned,
    valheimCharacterClaimed,
    valheimCharactersHandler,
    valheimCharacterUnclaimed,
} from '../../../test/mocks/valheim-armory-handlers';
import { VALHEIM_CHARACTERS_PAGE_SIZE } from '../lib/valheim-armory-api';
import { ValheimCharactersTab } from './valheim-characters-tab';

vi.mock('../../../hooks/use-auth', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../hooks/use-auth')>()),
    getAuthToken: vi.fn(() => 'test-token'),
}));

function Landed() {
    const loc = useLocation();
    return (
        <p>
            landed {loc.pathname} from {JSON.stringify(loc.state)}
        </p>
    );
}

function renderTab() {
    return renderWithProviders(
        <Routes>
            <Route
                path="/hubs/:id"
                element={<ValheimCharactersTab serverId={7} />}
            />
            <Route path="/valheim/characters/:id" element={<Landed />} />
        </Routes>,
        { initialEntries: ['/hubs/4'] },
    );
}

describe('ValheimCharactersTab', () => {
    it('lists the server characters with owner / Unclaimed chips and the count', async () => {
        let asked = '';
        server.use(
            http.get(VALHEIM_CHARACTERS_URL, ({ request }) => {
                asked = new URL(request.url).search;
                return HttpResponse.json({
                    data: [
                        valheimCharacterUnclaimed,
                        valheimCharacterClaimed,
                        valheimCharacterAssigned,
                    ],
                });
            }),
        );
        renderTab();
        const list = await screen.findByRole('list');
        expect(asked).toBe('?serverId=7&page=1&pageSize=50');
        expect(within(list).getAllByRole('listitem')).toHaveLength(3);
        expect(
            screen.getByRole('heading', { name: 'Characters 3' }),
        ).toBeInTheDocument();
        expect(screen.getByText('Unclaimed')).toHaveAttribute(
            'data-tone',
            'neutral',
        );
        expect(screen.getAllByText('member1')).toHaveLength(2);
        expect(screen.getAllByText('World Midgard')).toHaveLength(3);
    });

    it('opens a character page and carries the hub path for the crumb', async () => {
        server.use(valheimCharactersHandler([valheimCharacterClaimed]));
        renderTab();
        const link = await screen.findByRole('link', { name: 'Open Hrafn' });
        expect(link).toHaveAttribute('href', '/valheim/characters/12');
        await userEvent.click(link);
        expect(
            screen.getByText(
                'landed /valheim/characters/12 from {"hubPath":"/hubs/4#characters"}',
            ),
        ).toBeInTheDocument();
    });
});

describe('ValheimCharactersTab (empty and error states)', () => {
    it('says what to do when the server has no characters', async () => {
        server.use(valheimCharactersHandler([]));
        renderTab();
        expect(
            await screen.findByText(/No characters yet/),
        ).toBeInTheDocument();
        expect(screen.queryByRole('list')).not.toBeInTheDocument();
    });

    it('shows an alert when the list fails', async () => {
        server.use(
            http.get(VALHEIM_CHARACTERS_URL, () =>
                HttpResponse.json({ message: 'boom' }, { status: 500 }),
            ),
        );
        renderTab();
        expect(await screen.findByRole('alert')).toHaveTextContent(
            "Couldn't load characters",
        );
    });
});

describe('ValheimCharactersTab (pagination)', () => {
    it('loads further pages, keeps loaded rows and counts them all', async () => {
        const many = Array.from(
            { length: VALHEIM_CHARACTERS_PAGE_SIZE },
            (_, i) => ({
                ...valheimCharacterUnclaimed,
                id: 100 + i,
                name: `Viking ${i}`,
            }),
        );
        server.use(
            http.get(VALHEIM_CHARACTERS_URL, ({ request }) => {
                const page = new URL(request.url).searchParams.get('page');
                return HttpResponse.json({
                    data:
                        page === '1'
                            ? many
                            : [
                                  valheimCharacterClaimed,
                                  valheimCharacterAssigned,
                              ],
                });
            }),
        );
        renderTab();
        expect(
            await screen.findByRole('heading', { name: 'Characters 50+' }),
        ).toBeInTheDocument();
        await userEvent.click(
            screen.getByRole('button', { name: 'Load more characters' }),
        );
        expect(
            await screen.findByRole('heading', { name: 'Characters 52' }),
        ).toBeInTheDocument();
        expect(
            within(screen.getByRole('list')).getAllByRole('listitem'),
        ).toHaveLength(52);
        expect(
            screen.queryByRole('button', { name: 'Load more characters' }),
        ).toBeNull();
    });
});

describe('ValheimCharactersTab (count)', () => {
    it('prefers the response total over the loaded row count', async () => {
        server.use(
            http.get(VALHEIM_CHARACTERS_URL, () =>
                HttpResponse.json({
                    data: [valheimCharacterUnclaimed, valheimCharacterClaimed],
                    total: 120,
                }),
            ),
        );
        renderTab();
        expect(
            await screen.findByRole('heading', { name: 'Characters 120' }),
        ).toBeInTheDocument();
    });
});
