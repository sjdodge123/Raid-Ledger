/**
 * ROK-2412 — a Stream Announcements row: the purpose chip on the shared
 * read-only StatusChip (tokens, never a raw hue), no game on the info line,
 * and its editor carries no game picker or voice tuning.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChannelBindingDto } from '@raid-ledger/contract';
import { ChannelBindingRow } from './ChannelBindingRow';

vi.mock('../../hooks/use-game-search', () => ({ useGameSearch: vi.fn(() => ({ data: undefined, isLoading: false })) }));

function streamBinding(overrides: Partial<ChannelBindingDto> = {}): ChannelBindingDto {
    return {
        id: 'b-s', guildId: 'g', channelId: 'c', channelName: 'go-live', channelType: 'text',
        bindingPurpose: 'stream-announcements', gameId: null, config: null,
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...overrides,
    };
}

function Harness({ binding }: { binding: ChannelBindingDto }) {
    return (
        <ChannelBindingRow binding={binding} isEditing={false} setEditingId={vi.fn()} onSave={vi.fn()}
            onDelete={vi.fn()} isSaving={false} saveLocked={false} isRemoving={false} />
    );
}

describe('ChannelBindingRow — Stream Announcements (ROK-2412)', () => {
    it('shows the purpose chip named in its title and a line with no game', () => {
        render(<Harness binding={streamBinding({ gameName: 'Valheim' })} />);
        const row = screen.getByTestId('channel-binding-row');
        const chip = within(row).getByTitle('Purpose: Stream Announcements');
        expect(chip).toHaveTextContent('Stream Announcements');
        expect(chip).toHaveAttribute('data-tone', 'neutral');
        expect(within(row).getByText('All streams · Stream Announcements')).toBeInTheDocument();
        expect(row).not.toHaveTextContent('Valheim');
        expect(within(row).queryByText(/INERT/)).not.toBeInTheDocument();
    });

    it('its editor shows no game picker and no voice tuning fields', async () => {
        const setEditingId = vi.fn();
        const { rerender } = render(
            <ChannelBindingRow binding={streamBinding()} isEditing={false} setEditingId={setEditingId} onSave={vi.fn()}
                onDelete={vi.fn()} isSaving={false} saveLocked={false} isRemoving={false} />,
        );
        await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
        expect(setEditingId).toHaveBeenCalledWith('b-s');
        rerender(
            <ChannelBindingRow binding={streamBinding()} isEditing setEditingId={setEditingId} onSave={vi.fn()}
                onDelete={vi.fn()} isSaving={false} saveLocked={false} isRemoving={false} />,
        );
        expect(screen.getByRole('combobox', { name: 'Purpose' })).toHaveValue('stream-announcements');
        expect(screen.queryByRole('combobox', { name: 'Game' })).not.toBeInTheDocument();
        expect(screen.queryAllByRole('spinbutton')).toHaveLength(0);
    });
});
