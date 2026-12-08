import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UNLINK_ACTION_CLASS } from '../../plugins/twitch/twitch-verify-control';
import { InlineUnlinkDemo } from './inline-unlink-demo';

describe('InlineUnlinkDemo (ROK-2430: the ROK-2411 inline Unlink action on /dev/design-system)', () => {
    it('Unlink is a button inside the hint line that asks first: Cancel keeps the link', async () => {
        render(<InlineUnlinkDemo />);
        const line = screen.getByTestId('ds-inline-unlink');
        await userEvent.click(within(line).getByRole('button', { name: 'Unlink' }));
        const dialog = await screen.findByRole('alertdialog', { name: 'Unlink your Twitch account?' });
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(line, 'Cancel must not unlink').toHaveTextContent('Linked to your Twitch account.');
    });

    it('confirming unlinks the row; the sample shares the shipped class string', async () => {
        render(<InlineUnlinkDemo />);
        const line = screen.getByTestId('ds-inline-unlink');
        const action = within(line).getByRole('button', { name: 'Unlink' });
        expect(action.className, 'the demo drifted from the Twitch row recipe').toContain(UNLINK_ACTION_CLASS);
        await userEvent.click(action);
        const dialog = await screen.findByRole('alertdialog', { name: 'Unlink your Twitch account?' });
        await userEvent.click(within(dialog).getByRole('button', { name: 'Unlink' }));
        expect(line).toHaveTextContent('Not linked.');
        expect(within(line).queryByRole('button', { name: 'Unlink' })).not.toBeInTheDocument();
    });
});
