/**
 * IconButton on /dev/design-system (ROK-2344): every variant, the three visual
 * sizes inside the same 44px hit area (dashed outline = the hit area), and the
 * disabled state. Mock handlers only.
 */
import type { JSX } from 'react';
import { XMarkIcon, ChevronLeftIcon } from '@heroicons/react/24/outline';
import { IconButton, type IconButtonVariant } from '../../components/ui/icon-button';
import { StateFrame } from './design-system-bits';

const VARIANTS: readonly IconButtonVariant[] = ['ghost', 'ghost-danger', 'secondary', 'primary', 'destructive', 'destructive-soft'];
const HIT_OUTLINE = 'outline-1 outline-dashed outline-edge';

function OnFillAndDisabled(): JSX.Element {
    return (
        <StateFrame label="IconButton — on a fill, and disabled" note={'on-fill inherits the banner\'s label colour; hitArea="overlay" keeps the banner from growing (the 44px target is a ::before).'}>
            <span className="inline-flex items-center gap-2 rounded-md bg-warning px-3 py-2 text-sm text-white">
                Banner
                <IconButton variant="on-fill" size="xs" hitArea="overlay" aria-label="Dismiss banner">
                    <XMarkIcon className="h-4 w-4" />
                </IconButton>
            </span>
            <IconButton variant="secondary" size="xs" disabled aria-label="Step up (disabled)">
                <span className="text-sm leading-none font-bold">+</span>
            </IconButton>
        </StateFrame>
    );
}

export function IconButtonDemo(): JSX.Element {
    return (
        <>
            <StateFrame label="IconButton — variants" note="aria-label is required by the type. The hit area is 44×44 at every size.">
                {VARIANTS.map((v) => (
                    <IconButton key={v} variant={v} size="md" aria-label={`Close (${v})`} onClick={() => {}}>
                        <XMarkIcon className="h-5 w-5" />
                    </IconButton>
                ))}
            </StateFrame>
            <StateFrame label="IconButton — sizes" note="xs 24px (steppers), sm 32px (banners, rows), md 44px. Dashed = hit area.">
                <IconButton size="xs" variant="secondary" aria-label="Step down" className={HIT_OUTLINE}>
                    <span className="text-sm leading-none font-bold">&minus;</span>
                </IconButton>
                <IconButton size="sm" aria-label="Back (sm)" className={HIT_OUTLINE}><ChevronLeftIcon className="h-5 w-5" /></IconButton>
                <IconButton size="md" aria-label="Back (md)" className={HIT_OUTLINE}><ChevronLeftIcon className="h-5 w-5" /></IconButton>
            </StateFrame>
            <OnFillAndDisabled />
        </>
    );
}
