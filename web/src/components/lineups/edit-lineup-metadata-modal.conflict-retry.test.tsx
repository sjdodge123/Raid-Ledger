/**
 * ROK-2424 (backlog L4777): a target edit made while the lineup was building
 * is still sent after the lineup leaves building, so the server's 409 reaches
 * the user (Codex round 5). The NEXT Save must then carry only title and
 * description; otherwise every Save 409s and the title edit can never land.
 * Real mutation hook + MSW, so the 409 travels through `fetchApi`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server } from '../../test/mocks/server';
import { renderWithProviders } from '../../test/render-helpers';
import { EditLineupMetadataModal } from './edit-lineup-metadata-modal';

vi.mock('../../lib/toast', () => ({
    toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from '../../lib/toast';

const API_BASE = 'http://localhost:3000';
const CONFLICT = 'Nomination target can only be changed while nominating';

/** Records each PATCH body; the first answers 409, later ones 200. */
function mockMetadataPatch(): Array<Record<string, unknown>> {
    const bodies: Array<Record<string, unknown>> = [];
    server.use(
        http.patch(`${API_BASE}/lineups/7/metadata`, async ({ request }) => {
            const raw: unknown = await request.json();
            if (typeof raw !== 'object' || raw === null) throw new Error('non-object PATCH body');
            bodies.push(Object.fromEntries(Object.entries(raw)));
            if (bodies.length === 1) return HttpResponse.json({ message: CONFLICT }, { status: 409 });
            return HttpResponse.json({ id: 7 });
        }),
    );
    return bodies;
}

function must<T>(value: T | undefined, label: string): T {
    if (value === undefined) throw new Error(`missing ${label}`);
    return value;
}

/** Opens with the target shown, edits title + pct, then optionally drops the live target. */
function renderEdited(keepTarget: boolean): { onClose: ReturnType<typeof vi.fn>; showTarget: () => void } {
    const onClose = vi.fn();
    const target = { initialPct: 50, disarmed: false };
    const base = { lineupId: 7, initialTitle: 'Friday Lineup', initialDescription: null, onClose };
    const { rerender } = renderWithProviders(<EditLineupMetadataModal {...base} target={target} />);
    fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Saturday Lineup' } });
    fireEvent.change(screen.getByTestId('nomination-target-pct'), { target: { value: '60' } });
    rerender(<EditLineupMetadataModal {...base} target={keepTarget ? target : undefined} />);
    const showTarget = (): void => { rerender(<EditLineupMetadataModal {...base} target={target} />); };
    return { onClose, showTarget };
}

const save = (): void => { fireEvent.click(screen.getByRole('button', { name: /^Save/ })); };

describe('EditLineupMetadataModal — retry after the target 409 (ROK-2424)', () => {
    beforeEach(() => vi.clearAllMocks());

    it('surfaces the first 409, then saves title/description without the stale target', async () => {
        const bodies = mockMetadataPatch();
        const { onClose } = renderEdited(false);

        save();
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(CONFLICT));
        expect(must(bodies[0], 'first PATCH').nominationTargetPct, 'the first save must still send the edit').toBe(60);
        expect(onClose).not.toHaveBeenCalled();

        save();
        await waitFor(() => expect(bodies).toHaveLength(2));
        expect(
            Object.keys(must(bodies[1], 'second PATCH')),
            'after the 409 the hidden target must leave the PATCH body',
        ).toEqual(['title', 'description']);
        expect(must(bodies[1], 'second PATCH').title).toBe('Saturday Lineup');
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Lineup updated'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('keeps the target on retry while the target section is still shown', async () => {
        const bodies = mockMetadataPatch();
        renderEdited(true);

        save();
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(CONFLICT));
        save();
        await waitFor(() => expect(bodies).toHaveLength(2));
        expect(
            must(bodies[1], 'second PATCH').nominationTargetPct,
            'a visible target edit is never dropped silently',
        ).toBe(60);
    });

    it('shows the server pct, not the rejected one, when the target section reappears after the 409', async () => {
        mockMetadataPatch();
        const { showTarget } = renderEdited(false);

        save();
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(CONFLICT));
        showTarget(); // e.g. the lineup was reverted to building while the modal was open

        expect(
            screen.getByTestId('nomination-target-pct'),
            'the rejected 60 must not linger on screen where Save would not send it',
        ).toHaveDisplayValue('50');
    });
});
