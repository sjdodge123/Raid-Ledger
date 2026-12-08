/**
 * ROK-2411 — the Twitch row of the Streaming card, per the approved ROK-2410
 * mockup states 5 and 6:
 * - unverified: the editable field (ROK-2410) + hint + "Verify with Twitch"
 *   (secondary Button, only while the plugin is active AND `available`);
 * - verified: a locked (read-only) Input with a success StatusChip and an
 *   "Unlink" action → confirm → DELETE verification → toast. Unlink is offered
 *   even when the plugin is off or verification is unavailable.
 * Self-contained so ROK-2412 can add its announce switch under the row.
 */
import type { JSX } from 'react';
import { CheckIcon } from '@heroicons/react/20/solid';
import type { StreamLinkDto } from '@raid-ledger/contract';
import { Button } from '../../components/ui/button';
import { Field } from '../../components/ui/field';
import { TOUCH_HIT_44 } from '../../components/ui/icon-button-classes';
import { Input } from '../../components/ui/input';
import { StatusChip } from '../../components/ui/status-chip';
import { useConfirm } from '../../components/ui/use-confirm';
import { toast } from '../../lib/toast';
import { StreamLinkField, type StreamLinkFieldProps } from './stream-link-field';
import { StreamPlatformGlyph } from './stream-platform-glyph';
import { TwitchAnnounceOptIn } from './twitch-announce-opt-in';
import { useTwitchVerifyAvailable, useTwitchVerifyStart, useUnverifyTwitch } from './use-twitch-verify';

export const TWITCH_HINT_SAVED = 'Not verified. Verify to prove the channel is yours and to be announced in Discord when you go live.';
export const TWITCH_HINT_EMPTY = 'Sign in with Twitch to add and verify your channel.';
export const TWITCH_UNLINK_TITLE = 'Unlink your Twitch account?';
export const TWITCH_UNLINK_MESSAGE =
    'Your channel stays on your profile as an unverified link, and go-live announcements turn off.';

/**
 * The inline destructive text action (an underlined word inside a hint line) with its 44px
 * touch target as a `pointer-coarse` overlay (design-system §2.5). Shared with the
 * `/dev/design-system` example so the sample cannot drift from the shipped row.
 */
export const UNLINK_ACTION_CLASS = `inline font-medium text-secondary underline underline-offset-2 hover:text-foreground ${TOUCH_HIT_44}`;

export function TwitchVerifyButton({ className }: { className?: string }): JSX.Element {
    const { start, isPending } = useTwitchVerifyStart();
    return (
        <Button variant="secondary" onClick={() => void start()} loading={isPending} loadingLabel="Opening Twitch…"
            className={`shrink-0 ${className ?? ''}`} data-testid="twitch-verify">
            <StreamPlatformGlyph platform="twitch" className="h-4 w-4" />
            Verify with Twitch
        </Button>
    );
}

function UnlinkAction(): JSX.Element {
    const { confirm, confirmDialog } = useConfirm();
    const unverify = useUnverifyTwitch();
    const onUnlink = async (): Promise<void> => {
        const ok = await confirm({ title: TWITCH_UNLINK_TITLE, message: TWITCH_UNLINK_MESSAGE, confirmLabel: 'Unlink' });
        if (!ok) return;
        try {
            await unverify.mutateAsync();
            toast.success('Twitch channel unlinked');
        } catch (err) {
            toast.error(err instanceof Error && err.message ? err.message : 'Could not unlink your Twitch account');
        }
    };
    return (
        <>
            <Button variant="bare" onClick={() => void onUnlink()} disabled={unverify.isPending} data-testid="twitch-unlink"
                className={UNLINK_ACTION_CLASS}>
                Unlink
            </Button>
            {confirmDialog}
        </>
    );
}

function VerifiedChip(): JSX.Element {
    return (
        <span className="flex items-center pr-2" data-testid="twitch-verified">
            <StatusChip tone="success" title="Verified with Twitch" className="gap-1">
                <CheckIcon aria-hidden="true" className="h-3 w-3" />Verified
            </StatusChip>
        </span>
    );
}

/**
 * Mockup state 6 — locked to the verified account; changes only through Unlink.
 * Unlink is an inline text action with a 44px touch target (`TOUCH_HIT_44`,
 * design-system §2.5): the overlay spills 14px above and below the 16px hint
 * line, so on `pointer-coarse` the line gets that much gap from the field above
 * (`mt-1` + `pt-2.5`); below, the form's `space-y-4` (16px) already clears it.
 */
export function TwitchVerifiedField({ handle }: { handle: string }): JSX.Element {
    const hint = (
        <span className="block pointer-coarse:pt-2.5">Linked to your Twitch account. <UnlinkAction /> to change it.</span>
    );
    return (
        <Field label="Twitch" hint={hint}>
            <Input value={handle} locked leading={<StreamPlatformGlyph platform="twitch" />} trailing={<VerifiedChip />} />
        </Field>
    );
}

/** Mockup state 5 — the ROK-2410 field, plus hint + Verify when verification is available. */
function TwitchUnverifiedRow({ link, field }: { link: StreamLinkDto | undefined; field: StreamLinkFieldProps }): JSX.Element {
    const available = useTwitchVerifyAvailable();
    if (!available) return <StreamLinkField {...field} />;
    return (
        <div className="flex flex-wrap items-start gap-2">
            <StreamLinkField {...field} hint={link ? TWITCH_HINT_SAVED : TWITCH_HINT_EMPTY} className="min-w-0 flex-[1_1_220px]" />
            <TwitchVerifyButton className="sm:mt-6" />
        </div>
    );
}

/** The Twitch row: verified (locked) or unverified (editable + Verify). */
export function TwitchLinkRow({ link, field }: { link: StreamLinkDto | undefined; field: StreamLinkFieldProps }): JSX.Element {
    const row = link?.verified ? <TwitchVerifiedField handle={link.handle} /> : <TwitchUnverifiedRow link={link} field={field} />;
    return <>{row}<TwitchAnnounceOptIn link={link} /></>;
}
