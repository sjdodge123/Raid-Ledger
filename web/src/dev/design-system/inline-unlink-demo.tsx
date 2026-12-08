/**
 * The inline "Unlink" text action on /dev/design-system (ROK-2430, from ROK-2411's Twitch row):
 * a destructive row action spelled as an underlined word inside a hint line, with the 44px touch
 * target as a `pointer-coarse` overlay (§2.5), behind the shared confirm. Mock state only.
 */
import { useState, type JSX } from 'react';
import { Button } from '../../components/ui/button';
import { useConfirm } from '../../components/ui/use-confirm';
import { UNLINK_ACTION_CLASS } from '../../plugins/twitch/twitch-verify-control';
import { StateFrame } from './design-system-bits';

export function InlineUnlinkDemo(): JSX.Element {
    const [linked, setLinked] = useState(true);
    const { confirm, confirmDialog } = useConfirm();
    const onUnlink = async (): Promise<void> => {
        const ok = await confirm({
            title: 'Unlink your Twitch account?',
            message: 'Demo only: nothing is sent. The row returns to its unlinked line.',
            confirmLabel: 'Unlink',
        });
        if (ok) setLinked(false);
    };
    return (
        <StateFrame label="Inline text action — Unlink"
            note="Button variant=bare + UNLINK_ACTION_CLASS (twitch-verify-control.tsx): underlined text-secondary word, TOUCH_HIT_44 overlay on pointer-coarse, always behind a confirm.">
            <p data-testid="ds-inline-unlink" className="text-sm text-muted">
                {linked ? (
                    <>Linked to your Twitch account.{' '}
                        <Button variant="bare" onClick={() => void onUnlink()} className={UNLINK_ACTION_CLASS}>Unlink</Button>
                        {' '}to change it.</>
                ) : (
                    <>Not linked.{' '}
                        <Button variant="bare" onClick={() => setLinked(true)} className={UNLINK_ACTION_CLASS}>Reset demo</Button></>
                )}
            </p>
            {confirmDialog}
        </StateFrame>
    );
}
