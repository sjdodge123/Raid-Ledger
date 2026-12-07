/**
 * ROK-2410 — the Streaming card on /profile/integrations: loading, error +
 * retry, empty, inline validation, server 400 on the field, canonical handle
 * after a save, a cleared field deletes its link, and the saving state.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { server } from '../../test/mocks/server';
import { renderWithProviders } from '../../test/render-helpers';
import { buildStreamLink, STREAM_LINKS_ME_URL, STREAM_LINK_WRITE_URL } from '../../test/mocks/stream-links-handlers';
import { toast } from '../../lib/toast';
import { StreamLinksCard } from './stream-links-card';

vi.mock('../../hooks/use-auth', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../hooks/use-auth')>()),
    useAuth: () => ({ user: { id: 7, username: 'Bramble' }, isAuthenticated: true }),
}));
vi.mock('../../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Write = { method: string; platform: string; body: unknown };

function serveLinks(links: ReturnType<typeof buildStreamLink>[]): void {
    server.use(http.get(STREAM_LINKS_ME_URL, () => HttpResponse.json({ data: links })));
}

/** Records every PUT/DELETE; PUT answers with the server-normalised row unless `reply` overrides. */
function recordWrites(reply?: (platform: string) => Response | undefined | Promise<Response | undefined>): Write[] {
    const writes: Write[] = [];
    server.use(
        http.put(STREAM_LINK_WRITE_URL, async ({ request, params }) => {
            const platform = String(params.platform);
            const body = (await request.json()) as { handle: string };
            writes.push({ method: 'PUT', platform, body });
            const custom = await reply?.(platform);
            if (custom) return custom;
            return HttpResponse.json(buildStreamLink('twitch', body.handle.replace(/^https:\/\/twitch\.tv\//, '').toLowerCase()));
        }),
        http.delete(STREAM_LINK_WRITE_URL, ({ params }) => {
            writes.push({ method: 'DELETE', platform: String(params.platform), body: null });
            return new HttpResponse(null, { status: 204 });
        }),
    );
    return writes;
}

function renderCard() {
    renderWithProviders(<StreamLinksCard />);
    return within(document.getElementById('streaming-links') ?? document.body);
}

beforeEach(() => vi.mocked(toast.success).mockClear());

describe('StreamLinksCard — states', () => {
    it('shows the heading and a loading skeleton while the links load', async () => {
        server.use(http.get(STREAM_LINKS_ME_URL, async () => { await delay('infinite'); return HttpResponse.json({ data: [] }); }));
        const card = renderCard();
        expect(card.getByRole('heading', { name: 'Streaming' })).toBeInTheDocument();
        expect(card.getByTestId('stream-links-skeleton')).toBeInTheDocument();
        expect(card.queryByLabelText('Twitch', { exact: true })).not.toBeInTheDocument();
    });

    it('shows QueryErrorState on a failed load and recovers on "Try again"', async () => {
        let calls = 0;
        server.use(http.get(STREAM_LINKS_ME_URL, () => {
            calls += 1;
            return calls === 1 ? HttpResponse.json({ message: 'boom' }, { status: 500 }) : HttpResponse.json({ data: [] });
        }));
        const card = renderCard();
        expect(await card.findByText("Couldn't load your streaming channels")).toBeInTheDocument();
        await userEvent.click(card.getByRole('button', { name: 'Try again' }));
        expect(await card.findByLabelText('Twitch', { exact: true })).toHaveValue('');
        expect(calls).toBe(2);
    });

    it('empty: three labelled fields with placeholder examples and a disabled Save', async () => {
        serveLinks([]);
        const card = renderCard();
        expect(await card.findByLabelText('Twitch', { exact: true })).toHaveAttribute('placeholder', 'Channel name or link');
        expect(card.getByLabelText('YouTube', { exact: true })).toHaveAttribute('placeholder', '@handle or link');
        expect(card.getByLabelText('Kick', { exact: true })).toHaveAttribute('placeholder', 'Channel name or link');
        expect(card.getAllByRole('button', { name: 'Save' })).toHaveLength(1);
        expect(card.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('saving: the button is busy and every input is disabled', async () => {
        serveLinks([]);
        recordWrites(async () => { await delay('infinite'); return undefined; });
        const card = renderCard();
        await userEvent.type(await card.findByLabelText('Twitch', { exact: true }), 'ninja');
        await userEvent.click(card.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(card.getByRole('button', { name: 'Saving…' })).toHaveAttribute('aria-busy', 'true'));
        for (const label of ['Twitch', 'YouTube', 'Kick']) {
            expect(card.getByLabelText(label, { exact: true })).toBeDisabled();
        }
    });
});

describe('StreamLinksCard — validation and saving', () => {
    it('an invalid Kick handle shows the api message inline and sends nothing', async () => {
        serveLinks([]);
        const writes = recordWrites();
        const card = renderCard();
        const kick = await card.findByLabelText('Kick', { exact: true });
        await userEvent.type(kick, 'bad name');
        await userEvent.click(card.getByRole('button', { name: 'Save' }));
        expect(kick).toHaveAttribute('aria-invalid', 'true');
        expect(card.getByRole('alert')).toHaveTextContent('Enter a Kick channel name, like ninja');
        expect(writes).toEqual([]);
    });

    it('submitting with Enter (no blur) still blocks an invalid handle with the api message', async () => {
        serveLinks([]);
        const writes = recordWrites();
        const card = renderCard();
        const twitch = await card.findByLabelText('Twitch', { exact: true });
        await userEvent.type(twitch, 'no spaces allowed{Enter}');
        expect(twitch).toHaveAttribute('aria-invalid', 'true');
        expect(card.getByRole('alert')).toHaveTextContent('Enter a Twitch channel name, like ninja');
        expect(writes).toEqual([]);
    });

    it('a server 400 shows the server message on that field', async () => {
        serveLinks([]);
        recordWrites(() => HttpResponse.json({ message: 'Twitch rejected that name' }, { status: 400 }));
        const card = renderCard();
        const twitch = await card.findByLabelText('Twitch', { exact: true });
        await userEvent.type(twitch, 'ninja');
        await userEvent.click(card.getByRole('button', { name: 'Save' }));
        expect(await card.findByRole('alert')).toHaveTextContent('Twitch rejected that name');
        expect(twitch).toHaveAttribute('aria-invalid', 'true');
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('a pasted URL becomes the canonical handle after a successful save, with a toast', async () => {
        serveLinks([]);
        const writes = recordWrites();
        const card = renderCard();
        const twitch = await card.findByLabelText('Twitch', { exact: true });
        await userEvent.type(twitch, 'https://twitch.tv/NINJA');
        await userEvent.click(card.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(twitch).toHaveValue('ninja'));
        expect(writes).toEqual([{ method: 'PUT', platform: 'twitch', body: { handle: 'https://twitch.tv/NINJA' } }]);
        expect(toast.success).toHaveBeenCalledWith('Streaming channels saved');
    });

    it('clearing a saved field and saving deletes that link', async () => {
        serveLinks([buildStreamLink('twitch', 'ninja'), buildStreamLink('kick', 'ninja')]);
        const writes = recordWrites();
        const card = renderCard();
        const twitch = await card.findByLabelText('Twitch', { exact: true });
        expect(twitch).toHaveValue('ninja');
        await userEvent.clear(twitch);
        await userEvent.click(card.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(writes).toEqual([{ method: 'DELETE', platform: 'twitch', body: null }]));
        expect(card.getByLabelText('Kick', { exact: true })).toHaveValue('ninja');
    });
});
