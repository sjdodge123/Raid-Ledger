/** ROK-1942 — the Gallery dialog: viewer keys + buttons over the filtered set, focus return, chips, See-all paging, role-gated actions. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JSX } from 'react';
import { http, HttpResponse } from 'msw';
import { HUB_MEDIA_KINDS, type HubMediaItem, type HubMediaListResponse } from '@raid-ledger/contract';
import { server } from '../../../test/mocks/server';
import type { QueryClient } from '@tanstack/react-query';
import { createTestQueryClient, renderWithProviders } from '../../../test/render-helpers';
import { HUB_MEDIA_LIST_URL, hubMediaFileHandler, hubMediaItem } from '../../../test/mocks/hub-media-handlers';
import { hubPictureLinkMeta } from '../../../lib/hub-media-query';
import { HubGalleryDialog } from './hub-gallery-dialog';
import { type HubGalleryOpenRequest, useHubGalleryStore } from './hub-gallery-store';

/** 30 items: death every 3rd (ids 1, 4, 7, …), else screenshot / image. Paged by offset cursors. */
const ITEMS: HubMediaItem[] = Array.from({ length: 30 }, (_, i) =>
    hubMediaItem(i + 1, i % 3 === 0 ? 'death' : i % 3 === 1 ? 'screenshot' : 'image'));

function pagedHandler(items: HubMediaItem[], calls: string[] = []) {
    return http.get(HUB_MEDIA_LIST_URL, ({ request }) => {
        const url = new URL(request.url);
        calls.push(url.search);
        const kind = url.searchParams.get('kind');
        const matching = items.filter((i) => kind === null || i.kind === kind || (kind === 'screenshot' && i.kind === 'image'));
        const limit = Number(url.searchParams.get('limit'));
        const offset = Number(url.searchParams.get('cursor') ?? '0');
        const end = offset + limit;
        const body: HubMediaListResponse = {
            items: matching.slice(offset, end), nextCursor: end < matching.length ? String(end) : null,
            total: matching.length, kinds: HUB_MEDIA_KINDS.filter((k) => items.some((i) => i.kind === k)),
        };
        return HttpResponse.json(body);
    });
}

const triggers: HTMLElement[] = [];
const realMatchMedia = window.matchMedia;
function setDesktop(desktop: boolean): void {
    window.matchMedia = ((query: string) => ({
        ...realMatchMedia(query), matches: query.includes('1024px') ? desktop : false,
    })) as typeof window.matchMedia;
}

function Harness({ canEdit = false }: { canEdit?: boolean }): JSX.Element | null {
    const request = useHubGalleryStore((s) => s.request);
    return request === null ? null : <HubGalleryDialog request={request} canEdit={canEdit} />;
}

/** ROK-1965: Remove rights ride on each item (`canRemove`, computed server-side per viewer). */
const removable = (items: HubMediaItem[]): HubMediaItem[] => items.map((i) => ({ ...i, canRemove: true }));

function open(over: Partial<HubGalleryOpenRequest> = {}, roles: { canEdit?: boolean } = {}, queryClient?: QueryClient) {
    const trigger = document.createElement('button');
    trigger.textContent = 'tile';
    document.body.appendChild(trigger);
    triggers.push(trigger);
    useHubGalleryStore.setState({
        filters: {}, request: { guildId: 5, mode: 'viewer', filter: 'all', index: 0, returnFocus: trigger, ...over },
    });
    renderWithProviders(<Harness {...roles} />, queryClient === undefined ? {} : { queryClient });
    return trigger;
}

const dialog = (): HTMLElement => screen.getByRole('dialog');
const caption = async (): Promise<string> => (await screen.findByTestId('hub-gallery-caption')).textContent ?? '';
const who = (n: number): RegExp => new RegExp(`Player${n}(?!\\d)`);
const counter = (): string => screen.getByTestId('hub-gallery-viewer').querySelector('[aria-live]')?.textContent ?? '';

beforeEach(() => { server.use(hubMediaFileHandler, pagedHandler(ITEMS)); setDesktop(true); });
afterEach(() => { window.matchMedia = realMatchMedia; triggers.splice(0).forEach((t) => t.remove()); });

describe('HubGalleryDialog — viewer navigation', () => {
    it('opens at the requested index; → / ← and the buttons move; "n of N"', async () => {
        open({ index: 2 });
        expect(await caption()).toMatch(who(3));
        expect(counter()).toBe('3 of 30');
        fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
        expect(await caption()).toMatch(who(4));
        fireEvent.keyDown(dialog(), { key: 'ArrowLeft' });
        fireEvent.keyDown(dialog(), { key: 'ArrowLeft' });
        expect(await caption()).toMatch(who(2));
        fireEvent.click(screen.getByRole('button', { name: 'Next picture' }));
        expect(await caption()).toMatch(who(3));
        fireEvent.click(screen.getByRole('button', { name: 'Previous picture' }));
        fireEvent.click(screen.getByRole('button', { name: 'Previous picture' }));
        expect(counter()).toBe('1 of 30');
        expect(screen.getByRole('button', { name: 'Previous picture' })).toHaveAttribute('aria-disabled', 'true');
    });

    it('a ←/→ aimed at the page behind the dialog does nothing', async () => {
        open({ index: 2 });
        expect(await caption()).toMatch(who(3));
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        fireEvent.keyDown(document, { key: 'ArrowRight' });
        expect(counter()).toBe('3 of 30');
    });

    it('reaching an end keeps focus on the (aria-disabled, still focusable) Prev button', async () => {
        open({ index: 1 });
        expect(await caption()).toMatch(who(2));
        const prev = screen.getByRole('button', { name: 'Previous picture' });
        prev.focus();
        fireEvent.click(prev);
        expect(counter()).toBe('1 of 30');
        expect(prev).not.toBeDisabled();
        expect(prev).toHaveAttribute('aria-disabled', 'true');
        expect(document.activeElement).toBe(prev);
        fireEvent.click(prev);
        expect(counter()).toBe('1 of 30');
    });

    it('the picture sits on the media-well token (dark in every scheme), never the page backdrop', async () => {
        open({ index: 0 });
        expect(await caption()).toMatch(who(1));
        const stage = screen.getByTestId('hub-gallery-stage');
        expect(stage).toHaveClass('bg-media-well');
        expect(stage).not.toHaveClass('bg-backdrop');
    });
});

describe('HubGalleryDialog — viewer filter and paging', () => {
    it('Prev / Next walk only the filtered set (Deaths), paging past the loaded end', async () => {
        open({ filter: 'death', index: 0 });
        expect(await caption()).toMatch(who(1));
        expect(counter()).toBe('1 of 10');
        fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
        expect(await caption()).toMatch(who(4));
        expect(await caption()).toMatch(/^Death/);
    });

    it('Next pages in the next cursor page at the end of the loaded list', async () => {
        open({ index: 23 });
        expect(await caption()).toMatch(who(24));
        fireEvent.click(screen.getByRole('button', { name: 'Next picture' }));
        await waitFor(() => expect(counter()).toBe('25 of 30'));
        expect(await caption()).toMatch(who(25));
    });

    it('a dialog chip narrows the set, restarts at its first picture and syncs the card filter', async () => {
        open({ index: 1 });
        expect(await caption()).toMatch(who(2));
        fireEvent.click(screen.getByTestId('hub-gallery-chip-death'));
        await waitFor(() => expect(counter()).toBe('1 of 10'));
        expect(await caption()).toMatch(who(1));
        expect(useHubGalleryStore.getState().filters[5]).toBe('death');
    });
});

describe('HubGalleryDialog — viewer seek by id', () => {
    it('opens the clicked picture by id even when the list moved since the strip fetched it', async () => {
        server.use(pagedHandler([hubMediaItem(31, 'screenshot'), ...ITEMS]));
        open({ index: 2, mediaId: 3 });
        expect(await caption()).toMatch(who(3));
        fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
        expect(await caption()).toMatch(who(4));
    });

    it('opens a picture beyond the first loaded page: pages in until its id is loaded, never showing another one first', async () => {
        open({ index: 0, mediaId: 28 });
        expect(await caption()).toMatch(who(28));
        expect(counter()).toBe('28 of 30');
    });

    it('a fresh upload opened from the strip resolves against the refetched list, not a stale cached one (ROK-1965)', async () => {
        // The dialog's pages query is cached from an earlier open: page 1 of the OLD list, more to load.
        const queryClient = createTestQueryClient();
        const stale: HubMediaListResponse = { items: ITEMS.slice(0, 24), nextCursor: '24', total: 30, kinds: ['death', 'screenshot', 'image'] };
        queryClient.setQueryData(['hub-media', 5, 'pages', 'all'], { pages: [stale], pageParams: [null] });
        await queryClient.invalidateQueries({ queryKey: ['hub-media', 5] });
        server.use(pagedHandler([hubMediaItem(99, 'upload'), ...ITEMS]));
        open({ index: 0, mediaId: 99 }, {}, queryClient);
        await waitFor(() => expect(counter()).toBe('1 of 31'));
        expect(await caption()).toMatch(who(99));
    });

    it('a seek whose page-in an invalidate cancels asks again once the refetch lands, never "Loading…" forever', async () => {
        const queryClient = createTestQueryClient();
        let release = (): void => undefined;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        let pageIns = 0;
        // The seek's first page-in hangs until released; later ones fall through to the paged handler.
        server.use(http.get(HUB_MEDIA_LIST_URL, async ({ request }) => {
            if (new URL(request.url).searchParams.get('cursor') !== null && pageIns++ === 0) await gate;
            return undefined;
        }));
        // Only Date is faked (RTL's waitFor needs real timers): the refetch's dataUpdatedAt moves deterministically.
        const t0 = Date.UTC(2026, 0, 1);
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            vi.setSystemTime(t0);
            open({ index: 0, mediaId: 28 }, {}, queryClient);
            await waitFor(() => expect(pageIns).toBe(1));
            vi.setSystemTime(t0 + 1000);
            await act(() => queryClient.invalidateQueries({ queryKey: ['hub-media', 5] }));
            release();
            await waitFor(() => expect(screen.queryByText('Loading pictures…')).not.toBeInTheDocument());
            expect(await caption()).toMatch(who(28));
            expect(counter()).toBe('28 of 30');
        } finally {
            vi.useRealTimers();
        }
    });

    it('an id in no page falls back to the requested index once every page is loaded', async () => {
        const calls: string[] = [];
        server.use(pagedHandler(ITEMS, calls));
        open({ index: 2, mediaId: 999 });
        expect(await caption()).toMatch(who(3));
        expect(calls).toHaveLength(2);
    });
});

describe('HubGalleryDialog — viewer moderation and close', () => {
    it('removing the last picture of the selected kind falls the dialog filter back to All', async () => {
        const items = removable([hubMediaItem(1, 'death'), hubMediaItem(2, 'screenshot')]);
        server.use(pagedHandler(items), http.delete('http://localhost:3000/hubs/:guildId/media/:id', ({ params }) => {
            items.splice(items.findIndex((i) => String(i.id) === params.id), 1);
            return new HttpResponse(null, { status: 204 });
        }));
        open({ filter: 'death', index: 0 });
        expect(await caption()).toMatch(who(1));
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
        fireEvent.click(screen.getByRole('button', { name: 'Remove for good' }));
        await waitFor(() => expect(useHubGalleryStore.getState().filters[5]).toBe('all'));
        expect(await caption()).toMatch(who(2));
        expect(screen.queryByTestId('hub-gallery-chip-death')).toBeNull();
    });

    it('Escape closes and returns focus to the tile that opened it', async () => {
        const trigger = open();
        await caption();
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => expect(useHubGalleryStore.getState().request).toBeNull());
        await waitFor(() => expect(document.activeElement).toBe(trigger));
    });

    it('× closes and returns focus too', async () => {
        const trigger = open();
        await caption();
        fireEvent.click(screen.getByRole('button', { name: /close/i }));
        await waitFor(() => expect(document.activeElement).toBe(trigger));
    });
});

describe('HubGalleryDialog — roles', () => {
    it('a member gets no Hide or Remove', async () => {
        open();
        await caption();
        expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Back to all' })).toBeInTheDocument();
    });

    it('an editor gets Hide (PATCH {hidden:true}) but not Remove; a hidden item offers Unhide', async () => {
        const bodies: unknown[] = [];
        server.use(http.patch('http://localhost:3000/hubs/:guildId/media/:id', async ({ request, params }) => {
            bodies.push({ id: params.id, body: await request.json() });
            return HttpResponse.json({ ...hubMediaItem(1, 'death'), hidden: true });
        }));
        open({}, { canEdit: true });
        await caption();
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
        await waitFor(() => expect(bodies).toEqual([{ id: '1', body: { hidden: true } }]));
    });

    it('an editor sees Unhide on a hidden picture', async () => {
        server.use(pagedHandler([hubMediaItem(1, 'death', { hidden: true })]));
        open({}, { canEdit: true });
        await caption();
        expect(screen.getByRole('button', { name: 'Unhide' })).toBeInTheDocument();
    });

    it('Remove (item.canRemove) asks inline, then DELETEs', async () => {
        const deleted: string[] = [];
        server.use(pagedHandler(removable(ITEMS)), http.delete('http://localhost:3000/hubs/:guildId/media/:id', ({ params }) => {
            deleted.push(String(params.id));
            return new HttpResponse(null, { status: 204 });
        }));
        open();
        await caption();
        expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
        expect(deleted).toEqual([]);
        fireEvent.click(screen.getByRole('button', { name: 'Remove for good' }));
        await waitFor(() => expect(deleted).toEqual(['1']));
    });
});

describe('HubGalleryDialog — uploads (ROK-1965)', () => {
    it('shows Remove exactly on the pictures whose item says canRemove', async () => {
        server.use(pagedHandler([hubMediaItem(1, 'upload', { canRemove: true }), hubMediaItem(2, 'upload')]));
        open();
        expect(await caption()).toMatch(who(1));
        expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
        fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
        expect(await caption()).toMatch(who(2));
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    });

    it('an upload\'s caption says "Uploaded", a Discord post "From Discord"', async () => {
        server.use(pagedHandler([
            hubMediaItem(1, 'upload', { source: { type: 'upload', label: 'Uploaded' } }), hubMediaItem(2, 'screenshot'),
        ]));
        open();
        const first = await caption();
        expect(first).toContain('Uploaded');
        expect(first).not.toContain('From');
        fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
        await waitFor(() => expect(screen.getByTestId('hub-gallery-caption').textContent).toContain('From Discord'));
    });

    it('a BG3 save\'s caption shows its source label alone — "Game save", not "From Game save" (ROK-1959)', async () => {
        server.use(pagedHandler([hubMediaItem(1, 'save', { source: { type: 'bg3-save', label: 'Game save' } })]));
        open();
        const first = await caption();
        expect(first).toContain('Game save');
        expect(first).not.toContain('From Game save');
    });

    it('the grid footer offers Add picture even with nothing more to load', async () => {
        server.use(pagedHandler(ITEMS.slice(0, 3)));
        open({ mode: 'grid' });
        await waitFor(() => expect(screen.getAllByTestId('hub-gallery-tile')).toHaveLength(3));
        expect(screen.getByRole('button', { name: 'Add picture' })).toBeInTheDocument();
        expect(screen.getByTestId('hub-gallery-grid-add-picture-input').getAttribute('accept')).toBe('image/png,image/jpeg,image/webp');
        expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    });
});

describe('HubGalleryDialog — See all grid', () => {
    it('shows the first page, Load more follows nextCursor, a tile opens the viewer at its index', async () => {
        const calls: string[] = [];
        server.use(pagedHandler(ITEMS, calls));
        open({ mode: 'grid' });
        await waitFor(() => expect(screen.getAllByTestId('hub-gallery-tile')).toHaveLength(24));
        expect(screen.getByText('30 pictures')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
        await waitFor(() => expect(screen.getAllByTestId('hub-gallery-tile')).toHaveLength(30));
        expect(calls.at(-1)).toContain('cursor=24');
        expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
        const tile = screen.getAllByTestId('hub-gallery-tile')[26];
        if (tile === undefined) throw new Error('tile 27 missing');
        await act(async () => { fireEvent.click(tile); });
        expect(await caption()).toMatch(who(27));
        fireEvent.click(screen.getByRole('button', { name: 'Back to all' }));
        await waitFor(() => expect(screen.getByTestId('hub-gallery-grid')).toBeInTheDocument());
    });

    it('the grid chips narrow it (Screenshots = screenshot + image)', async () => {
        open({ mode: 'grid' });
        await waitFor(() => expect(screen.getAllByTestId('hub-gallery-tile')).toHaveLength(24));
        fireEvent.click(screen.getByTestId('hub-gallery-chip-screenshot'));
        await waitFor(() => expect(screen.getByText('20 pictures')).toBeInTheDocument());
        expect(screen.getAllByTestId('hub-gallery-tile').every((t) => t.dataset.kind !== 'death')).toBe(true);
    });

    it('renders as a BottomSheet below 1024px with the same viewer', async () => {
        setDesktop(false);
        open({ index: 0 });
        expect(await caption()).toMatch(who(1));
        expect(screen.getByRole('button', { name: 'Next picture' })).toBeInTheDocument();
    });
});

/** ROK-2027: a plugin-resolved subject (one Deaths bar) — ids 1, 2, 4 of mixed kinds, never narrowed by `kind` (D7). Unscoped requests fall through. */
function subjectHandler(calls: string[]) {
    const scoped = ITEMS.filter((i) => [1, 2, 4].includes(i.id));
    return http.get(HUB_MEDIA_LIST_URL, ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get('subject') === null) return undefined;
        calls.push(url.search);
        const body: HubMediaListResponse = { items: scoped, nextCursor: null, total: scoped.length, kinds: ['death', 'screenshot'] };
        return HttpResponse.json(body);
    });
}

const CALLAHAN = { id: 'valheim-death:c42', label: 'Callahan' };

describe('HubGalleryDialog — scoped to a subject (ROK-2027)', () => {
    it('shows one removable "<Name>\'s deaths" chip instead of All/Deaths/Screenshots, and fetches by subject without kind', async () => {
        const calls: string[] = [];
        server.use(subjectHandler(calls), pagedHandler(ITEMS, calls));
        open({ mode: 'grid', filter: 'death', subject: CALLAHAN });
        await waitFor(() => expect(calls[0]).toContain('subject=valheim-death%3Ac42'));
        expect(await screen.findByText('3 pictures')).toBeInTheDocument();
        expect(screen.getByTestId('hub-gallery-subject-chip')).toHaveTextContent("Callahan's deaths");
        expect(screen.getByRole('button', { name: "Remove Callahan's deaths" })).toBeInTheDocument();
        for (const f of ['all', 'death', 'screenshot']) expect(screen.queryByTestId(`hub-gallery-chip-${f}`)).toBeNull();
        expect(calls).toHaveLength(1);
        expect(calls[0]).not.toContain('kind=');
    });

    it('Remove returns to every death (Deaths chip pressed, no subject) and leaves the card filter alone', async () => {
        const calls: string[] = [];
        server.use(subjectHandler(calls), pagedHandler(ITEMS, calls));
        open({ mode: 'grid', filter: 'death', subject: CALLAHAN });
        expect(await screen.findByText('3 pictures')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: "Remove Callahan's deaths" }));
        await waitFor(() => expect(calls.at(-1)).not.toContain('subject='));
        expect(calls.at(-1)).toContain('kind=death');
        expect(await screen.findByText('10 pictures')).toBeInTheDocument();
        expect(screen.queryByTestId('hub-gallery-subject-chip')).toBeNull();
        expect(screen.getByTestId('hub-gallery-chip-death')).toHaveAttribute('aria-pressed', 'true');
        expect(useHubGalleryStore.getState().filters[5]).toBeUndefined();
    });

    it('the chip and its Remove button render in the phone BottomSheet too', async () => {
        setDesktop(false);
        server.use(subjectHandler([]));
        open({ mode: 'grid', filter: 'death', subject: CALLAHAN });
        expect(await screen.findByText('3 pictures')).toBeInTheDocument();
        const remove = within(screen.getByTestId('hub-gallery-subject-chip')).getByRole('button', { name: "Remove Callahan's deaths" });
        remove.focus();
        expect(document.activeElement).toBe(remove);
    });
});

/** ROK-2074 — a picture that is not a Gallery item (crest upload, BG3 save shot) opens alone. */
describe('HubGalleryDialog — single picture', () => {
    const single = { url: 'https://cdn.test/crest-lg.webp', alt: 'Iron Vanguard crest' };

    it('shows just the picture: no count, Prev / Next, chips, caption or per-media actions', async () => {
        open({ single });
        expect(await screen.findByRole('img', { name: 'Iron Vanguard crest' })).toHaveAttribute('src', single.url);
        expect(screen.getByRole('dialog', { name: 'Picture' })).toBeInTheDocument();
        for (const name of ['Previous picture', 'Next picture', 'Back to all', 'Hide', 'Remove', 'All']) {
            expect(screen.queryByRole('button', { name }), name).toBeNull();
        }
        expect(screen.queryByTestId('hub-gallery-caption')).toBeNull();
        expect(screen.queryByTestId('hub-gallery-viewer')).toBeNull();
    });

    it('Escape closes and returns focus to what opened it', async () => {
        const trigger = open({ single });
        await screen.findByRole('img', { name: 'Iron Vanguard crest' });
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => expect(useHubGalleryStore.getState().request).toBeNull());
        await waitFor(() => expect(document.activeElement).toBe(trigger));
    });

    it('an API path is fetched with the token; a failed image says so instead of a broken icon', async () => {
        Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:single'), revokeObjectURL: vi.fn() });
        try {
            open({ single: { url: '/hubs/5/media/9/file', alt: 'Save', auth: true } });
            const img = await screen.findByRole('img', { name: 'Save' });
            expect(img).toHaveAttribute('src', 'blob:single');
            fireEvent.error(img);
            expect(screen.getByText('Couldn’t load this picture.')).toBeInTheDocument();
        } finally {
            Reflect.deleteProperty(URL, 'createObjectURL');
            Reflect.deleteProperty(URL, 'revokeObjectURL');
        }
    });
});


/** ROK-2074 (Codex P2) — a stored picture link (crest, BG3 save shot) can outlive its Gallery picture. */
describe('HubGalleryDialog — stale picture links', () => {
    const crest = { url: 'https://cdn.test/crest-lg.webp', alt: 'Iron Vanguard crest' };

    it('a linked id no longer in the Gallery shows the fallback picture alone, never the first Gallery picture', async () => {
        open({ mediaId: 999, missing: crest });
        await waitFor(() => expect(screen.queryByText('Loading pictures…')).toBeNull());
        expect(screen.queryByTestId('hub-gallery-caption'), 'never another Gallery picture').toBeNull();
        expect(await screen.findByRole('img', { name: 'Iron Vanguard crest' })).toHaveAttribute('src', crest.url);
        expect(screen.getByRole('dialog', { name: 'Picture' })).toBeInTheDocument();
        expect(screen.queryByTestId('hub-gallery-caption')).toBeNull();
    });

    it('with no fallback it says the picture is gone instead of opening another one', async () => {
        open({ mediaId: 999, missing: null });
        await waitFor(() => expect(screen.queryByText('Loading pictures…')).toBeNull());
        expect(screen.queryByTestId('hub-gallery-caption'), 'never another Gallery picture').toBeNull();
        expect(screen.getByTestId('hub-gallery-missing')).toHaveTextContent('This picture is no longer in the Gallery.');
        expect(screen.queryByRole('button', { name: 'Next picture' })).toBeNull();
    });

    it('a linked id that IS in the Gallery still opens that picture', async () => {
        open({ mediaId: 3, missing: crest });
        expect(await caption()).toMatch(who(3));
    });

    it('a moderation write refreshes this hub\'s picture-link queries (hub page, plugin snapshots), not another hub\'s', async () => {
        server.use(pagedHandler(removable(ITEMS)), http.delete('http://localhost:3000/hubs/:guildId/media/:id', () => new HttpResponse(null, { status: 204 })));
        const queryClient = createTestQueryClient();
        const build = (key: readonly unknown[], guildId: number) => {
            queryClient.getQueryCache().build(queryClient, { queryKey: key, meta: hubPictureLinkMeta(guildId) });
            queryClient.setQueryData(key, { linked: true });
        };
        build(['hub-page', 5], 5);
        build(['plugin-snapshot', 5], 5);
        build(['hub-page', 6], 6);
        open({}, {}, queryClient);
        await caption();
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
        fireEvent.click(screen.getByRole('button', { name: 'Remove for good' }));
        await waitFor(() => expect(queryClient.getQueryState(['hub-page', 5])?.isInvalidated, 'hub 5 page').toBe(true));
        expect(queryClient.getQueryState(['plugin-snapshot', 5])?.isInvalidated, 'hub 5 plugin snapshot').toBe(true);
        expect(queryClient.getQueryState(['hub-page', 6])?.isInvalidated, 'hub 6 page untouched').toBe(false);
    });
});


/** ROK-2075 — zoom in the viewer and the single picture (the gesture maths: `use-gallery-zoom.test.tsx`). */
const stage = (): HTMLElement => screen.getByTestId('hub-gallery-stage');
const zoomed = (): string | null => stage().getAttribute('data-zoom');
const control = (name: string): HTMLElement => within(screen.getByRole('group', { name: 'Zoom' })).getByRole('button', { name });
const readout = (): string => screen.getByTestId('hub-gallery-zoom-readout').textContent ?? '';
const viewer = (): HTMLElement => screen.getByTestId('hub-gallery-viewer');
/**
 * The runner's `URL.createObjectURL` is Node's, and it rejects jsdom's Blob ("must be an instance of Blob"):
 * thrown inside `useHubMediaImageUrl`'s effect, it unmounts the whole tree once the picture bytes land, so a
 * longer case loses the dialog mid-test. Stub it, as the single-picture case above does (browsers share one Blob).
 */
function stubObjectUrls(): void {
    beforeEach(() => { Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:hub-media'), revokeObjectURL: vi.fn() }); });
    afterEach(() => { Reflect.deleteProperty(URL, 'createObjectURL'); Reflect.deleteProperty(URL, 'revokeObjectURL'); });
}

describe('HubGalleryDialog — zoom controls (ROK-2075)', () => {
    stubObjectUrls();

    it('−/+/Fit sit in a "Zoom" group, aria-disabled at fit, and work from the keyboard', async () => {
        const user = userEvent.setup();
        open();
        await caption();
        expect(control('Zoom out')).toHaveAttribute('aria-disabled', 'true');
        expect(control('Fit picture')).toHaveAttribute('aria-disabled', 'true');
        expect(control('Zoom in')).not.toHaveAttribute('aria-disabled');
        expect(readout()).toBe('Fit');
        control('Zoom in').focus();
        await user.keyboard('{Enter}');
        expect(zoomed(), 'Enter on Zoom in').toBe('1.50');
        expect(readout()).toBe('Zoom 150%');
        expect(control('Zoom out')).not.toHaveAttribute('aria-disabled');
        control('Fit picture').focus();
        await user.keyboard(' ');
        expect(zoomed(), 'Space on Fit').toBe('1.00');
        expect(readout()).toBe('Fit');
        expect(control('Fit picture')).toHaveAttribute('aria-disabled', 'true');
    });

    it('Zoom in stops at 4×, where it turns aria-disabled; Zoom out steps back', async () => {
        open();
        await caption();
        for (let i = 0; i < 5; i += 1) fireEvent.click(control('Zoom in'));
        expect(zoomed()).toBe('4.00');
        expect(control('Zoom in')).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(control('Zoom out'));
        expect(zoomed()).toBe('2.67');
    });

    it('+ and 0 on the viewer zoom and fit', async () => {
        open();
        await caption();
        fireEvent.keyDown(viewer(), { key: '+' });
        expect(zoomed()).toBe('1.50');
        fireEvent.keyDown(viewer(), { key: '0' });
        expect(zoomed()).toBe('1.00');
    });

});

describe('HubGalleryDialog — zoom and navigation (ROK-2075)', () => {
    stubObjectUrls();

    it('→ walks pictures at fit; while zoomed it pans and the picture stays', async () => {
        open();
        expect(await caption()).toMatch(who(1));
        fireEvent.keyDown(viewer(), { key: '+' });
        fireEvent.keyDown(viewer(), { key: 'ArrowRight' });
        expect(counter(), 'zoomed: → pans, never walks').toBe('1 of 30');
        expect(await caption()).toMatch(who(1));
        expect(zoomed()).toBe('1.50');
        fireEvent.keyDown(viewer(), { key: '0' });
        fireEvent.keyDown(viewer(), { key: 'ArrowRight' });
        expect(await caption(), 'at fit: → walks').toMatch(who(2));
        expect(counter()).toBe('2 of 30');
    });

    it('Next still works while zoomed and opens the next picture at fit', async () => {
        open();
        await caption();
        fireEvent.click(control('Zoom in'));
        expect(zoomed()).toBe('1.50');
        fireEvent.click(screen.getByRole('button', { name: 'Next picture' }));
        expect(await caption()).toMatch(who(2));
        expect(zoomed(), 'a new picture resets to fit').toBe('1.00');
        expect(readout()).toBe('Fit');
    });

    it('a touch swipe left at fit opens the next picture', async () => {
        open();
        expect(await caption()).toMatch(who(1));
        fireEvent.pointerDown(stage(), { pointerId: 7, pointerType: 'touch', button: 0, clientX: 200, clientY: 100 });
        fireEvent.pointerMove(stage(), { pointerId: 7, pointerType: 'touch', clientX: 100, clientY: 105 });
        fireEvent.pointerUp(stage(), { pointerId: 7, pointerType: 'touch', clientX: 100, clientY: 105 });
        expect(await caption()).toMatch(who(2));
    });

    it('closing drops the zoom: reopening starts at fit', async () => {
        const trigger = open();
        await caption();
        fireEvent.click(control('Zoom in'));
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => expect(useHubGalleryStore.getState().request).toBeNull());
        act(() => useHubGalleryStore.setState({ request: { guildId: 5, mode: 'viewer', filter: 'all', index: 0, returnFocus: trigger } }));
        await caption();
        expect(zoomed()).toBe('1.00');
    });

    it('the single picture (ROK-2074) gets the same controls and keys', async () => {
        open({ single: { url: 'https://cdn.test/crest-lg.webp', alt: 'Iron Vanguard crest' } });
        await screen.findByRole('img', { name: 'Iron Vanguard crest' });
        expect(control('Zoom in')).toBeInTheDocument();
        fireEvent.keyDown(screen.getByTestId('hub-gallery-single'), { key: '+' });
        expect(zoomed()).toBe('1.50');
        fireEvent.click(control('Fit picture'));
        expect(zoomed()).toBe('1.00');
    });
});

describe('HubGalleryDialog — zoomed arrows outside the region (ROK-2075 review)', () => {
    stubObjectUrls();

    it('while zoomed, → from the footer or the chips does not walk pictures either', async () => {
        open();
        expect(await caption()).toMatch(who(1));
        fireEvent.click(control('Zoom in'));
        fireEvent.keyDown(screen.getByRole('button', { name: 'Back to all' }), { key: 'ArrowRight' });
        expect(counter(), 'zoomed, focus on the footer: → never walks').toBe('1 of 30');
        fireEvent.keyDown(screen.getByTestId('hub-gallery-chip-all'), { key: 'ArrowRight' });
        expect(counter(), 'zoomed, focus on a chip: → never walks').toBe('1 of 30');
        fireEvent.click(control('Fit picture'));
        fireEvent.keyDown(screen.getByRole('button', { name: 'Back to all' }), { key: 'ArrowRight' });
        expect(await caption(), 'at fit: → from the footer walks').toMatch(who(2));
    });
});
