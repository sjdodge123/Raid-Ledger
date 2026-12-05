/**
 * ROK-2411 — the Twitch row of the Streaming card (spec Test Plan → Web
 * V1–V5; V6 lives in link-result-toast.test.ts) and the lock: a verified
 * Twitch draft is never dirty and never in a Save.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { TWITCH_PLUGIN_ID } from '@raid-ledger/contract';
import { server } from '../../test/mocks/server';
import { renderWithProviders } from '../../test/render-helpers';
import {
    buildStreamLink, buildVerifiedTwitchLink, STREAM_LINKS_ME_URL, TWITCH_VERIFICATION_URL, twitchAvailabilityHandler,
} from '../../test/mocks/stream-links-handlers';
import { toast } from '../../lib/toast';
import { startAccountLink } from '../../lib/api/link-start-api';
import { usePluginStore } from '../../stores/plugin-store';
import { draftsFrom, isDirty, lockedPlatforms, planSave } from './stream-links-form.helpers';
import { StreamLinksCard } from './stream-links-card';
import { TWITCH_HINT_EMPTY, TWITCH_HINT_SAVED, TWITCH_UNLINK_MESSAGE, TWITCH_UNLINK_TITLE } from './twitch-verify-control';

vi.mock('../../hooks/use-auth', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../hooks/use-auth')>()),
    useAuth: () => ({ user: { id: 7, username: 'Bramble' }, isAuthenticated: true }),
}));
vi.mock('../../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../lib/api/link-start-api', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../lib/api/link-start-api')>()),
    startAccountLink: vi.fn(() => new Promise<string>(() => undefined)),
}));

const initialSlugs = usePluginStore.getState().activeSlugs;
const setPluginActive = (on: boolean): void => usePluginStore.setState({
    activeSlugs: on ? new Set([...initialSlugs, TWITCH_PLUGIN_ID]) : new Set([...initialSlugs].filter((s) => s !== TWITCH_PLUGIN_ID)),
});

let links: ReturnType<typeof buildStreamLink>[] = [];
function serveLinks(next: ReturnType<typeof buildStreamLink>[]): void {
    links = next;
    server.use(http.get(STREAM_LINKS_ME_URL, () => HttpResponse.json({ data: links })));
}

function renderCard() {
    renderWithProviders(<StreamLinksCard />);
    return within(document.getElementById('streaming-links') ?? document.body);
}

beforeEach(() => {
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(startAccountLink).mockClear();
    setPluginActive(true);
});
afterEach(() => usePluginStore.setState({ activeSlugs: initialSlugs }));

describe('TwitchVerifyControl — availability', () => {
    it('V1: plugin inactive → no verify control and no availability request', async () => {
        setPluginActive(false);
        const calls = { count: 0 };
        server.use(twitchAvailabilityHandler(true, calls));
        serveLinks([buildStreamLink('twitch', 'brambleshot')]);
        const card = renderCard();
        expect(await card.findByLabelText('Twitch', { exact: true })).toHaveValue('brambleshot');
        expect(card.queryByTestId('twitch-verify')).not.toBeInTheDocument();
        expect(card.queryByText(TWITCH_HINT_SAVED)).not.toBeInTheDocument();
        expect(calls.count).toBe(0);
    });

    it('V2: available=false → no verify button on an unverified row', async () => {
        const calls = { count: 0 };
        server.use(twitchAvailabilityHandler(false, calls));
        serveLinks([buildStreamLink('twitch', 'brambleshot')]);
        const card = renderCard();
        expect(await card.findByLabelText('Twitch', { exact: true })).toBeEnabled();
        await waitFor(() => expect(calls.count).toBe(1));
        expect(card.queryByTestId('twitch-verify')).not.toBeInTheDocument();
    });

    it('V2: available=false (or plugin off) → a verified row still shows Verified + Unlink', async () => {
        setPluginActive(false);
        server.use(twitchAvailabilityHandler(false));
        serveLinks([buildVerifiedTwitchLink('brambleshot')]);
        const card = renderCard();
        expect(await card.findByTestId('twitch-verified')).toHaveTextContent(/^Verified$/);
        expect(card.getByTestId('twitch-unlink')).toBeInTheDocument();
        expect(card.queryByTestId('twitch-verify')).not.toBeInTheDocument();
    });
});

describe('TwitchVerifyControl — unverified (mockup state 5)', () => {
    it('shows the saved-handle hint and the Verify button', async () => {
        server.use(twitchAvailabilityHandler(true));
        serveLinks([buildStreamLink('twitch', 'brambleshot')]);
        const card = renderCard();
        expect(await card.findByTestId('twitch-verify')).toHaveTextContent('Verify with Twitch');
        expect(card.getByText(TWITCH_HINT_SAVED)).toBeInTheDocument();
        expect(card.getByLabelText('Twitch', { exact: true })).not.toHaveAttribute('readonly');
    });

    it('shows the empty hint when no Twitch handle is saved', async () => {
        server.use(twitchAvailabilityHandler(true));
        serveLinks([]);
        const card = renderCard();
        expect(await card.findByTestId('twitch-verify')).toBeInTheDocument();
        expect(card.getByText(TWITCH_HINT_EMPTY)).toBeInTheDocument();
    });

    it('V3: clicking Verify starts the twitch link and shows "Opening Twitch…", disabled', async () => {
        server.use(twitchAvailabilityHandler(true));
        serveLinks([buildStreamLink('twitch', 'brambleshot')]);
        const card = renderCard();
        await userEvent.click(await card.findByTestId('twitch-verify'));
        expect(startAccountLink).toHaveBeenCalledWith('twitch', undefined);
        const button = card.getByTestId('twitch-verify');
        expect(button).toHaveAttribute('aria-busy', 'true');
        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(button).toHaveAccessibleName('Opening Twitch…');
        await userEvent.click(button);
        expect(startAccountLink).toHaveBeenCalledTimes(1);
    });
});

describe('TwitchVerifyControl — verified (mockup state 6)', () => {
    it('V4: a locked read-only field with the handle, the Verified chip and the Unlink hint', async () => {
        server.use(twitchAvailabilityHandler(true));
        serveLinks([buildVerifiedTwitchLink('brambleshot'), buildStreamLink('youtube', '@bramble')]);
        const card = renderCard();
        expect(await card.findByTestId('twitch-verified')).toHaveTextContent(/^Verified$/);
        const input = card.getByLabelText('Twitch', { exact: true });
        expect(input).toHaveValue('brambleshot');
        expect(input).toHaveAttribute('readonly');
        expect(input).toHaveAttribute('data-locked', 'true');
        expect(card.getByText(/Linked to your Twitch account\./)).toBeInTheDocument();
        // m2: an inline text action with a 44px touch target (§2.5) and a neutral hover, not success green.
        const unlink = card.getByTestId('twitch-unlink');
        expect(unlink).toHaveTextContent(/^Unlink$/);
        expect(unlink.className).toContain('pointer-coarse:before:h-[max(100%,44px)]');
        expect(unlink.className).not.toContain('hover:text-success');
        expect(card.queryByTestId('twitch-verify')).not.toBeInTheDocument();
        expect(card.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('V5: Unlink → confirm → DELETE verification → toast, row back to unverified with the handle kept', async () => {
        server.use(twitchAvailabilityHandler(true));
        serveLinks([buildVerifiedTwitchLink('brambleshot')]);
        let deletes = 0;
        server.use(http.delete(TWITCH_VERIFICATION_URL, () => {
            deletes += 1;
            serveLinks([buildStreamLink('twitch', 'brambleshot')]);
            return new HttpResponse(null, { status: 204 });
        }));
        const card = renderCard();
        await userEvent.click(await card.findByTestId('twitch-unlink'));
        const dialog = await within(document.body).findByRole('alertdialog');
        expect(within(dialog).getByText(TWITCH_UNLINK_TITLE)).toBeInTheDocument();
        expect(within(dialog).getByText(TWITCH_UNLINK_MESSAGE)).toBeInTheDocument();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Unlink' }));
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Twitch channel unlinked'));
        expect(deletes).toBe(1);
        expect(await card.findByTestId('twitch-verify')).toBeInTheDocument();
        const input = card.getByLabelText('Twitch', { exact: true });
        expect(input).toHaveValue('brambleshot');
        expect(input).not.toHaveAttribute('readonly');
        expect(card.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('V5: Cancel makes no request', async () => {
        server.use(twitchAvailabilityHandler(true));
        serveLinks([buildVerifiedTwitchLink('brambleshot')]);
        let deletes = 0;
        server.use(http.delete(TWITCH_VERIFICATION_URL, () => { deletes += 1; return new HttpResponse(null, { status: 204 }); }));
        const card = renderCard();
        await userEvent.click(await card.findByTestId('twitch-unlink'));
        const dialog = await within(document.body).findByRole('alertdialog');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(within(document.body).queryByRole('alertdialog')).not.toBeInTheDocument());
        expect(deletes).toBe(0);
        expect(card.getByTestId('twitch-verified')).toBeInTheDocument();
    });
});

describe('the lock — a verified Twitch draft never saves', () => {
    const verified = [buildVerifiedTwitchLink('brambleshot'), buildStreamLink('kick', 'bramble')];
    const locked = lockedPlatforms(verified);

    it('locks only a verified twitch link', () => {
        expect([...locked]).toEqual(['twitch']);
        expect(lockedPlatforms([buildStreamLink('twitch', 'brambleshot')]).size).toBe(0);
    });

    it('planSave skips a changed or cleared twitch draft but still plans the other platforms', () => {
        const saved = draftsFrom(verified);
        const changed = planSave({ ...saved, twitch: 'someoneelse', youtube: '@bramble' }, saved, locked);
        expect(changed.ops).toEqual([{ platform: 'youtube', kind: 'put', handle: '@bramble' }]);
        expect(planSave({ ...saved, twitch: '' }, saved, locked).ops).toEqual([]);
        expect(isDirty({ ...saved, twitch: 'someoneelse' }, saved, locked)).toBe(false);
        expect(planSave({ ...saved, twitch: 'someoneelse' }, saved).ops).toHaveLength(1);
    });
});
