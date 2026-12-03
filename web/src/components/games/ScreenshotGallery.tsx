import { useState, useCallback, useEffect, useRef, type JSX, type RefObject } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { SCREENSHOT_INTRINSIC, screenshotSrcSetProps } from '../../lib/igdb-image';
import { useMediaQuery } from '../../hooks/use-media-query';
import { DESKTOP_MQ } from '../../lib/breakpoints';
import { Modal } from '../ui/modal';
import { BottomSheet } from '../ui/bottom-sheet';
import { Button } from '../ui/button';

/** `h-36` (144px) at the 889x500 aspect ratio paints a 256px-wide thumb. */
const THUMB_SIZES = '256px';

/** The viewer's well is the Modal body (`max-w-4xl`, 896px) or the full phone width. */
const VIEWER_SIZES = `(max-width: 1023px) 100vw, ${SCREENSHOT_INTRINSIC.width}px`;

interface ScreenshotGalleryProps {
    screenshots: string[];
    gameName: string;
}

function ViewerNav({ direction, disabled, onClick }: { direction: 'prev' | 'next'; disabled: boolean; onClick: () => void }) {
    const Icon = direction === 'prev' ? ChevronLeftIcon : ChevronRightIcon;
    const position = direction === 'prev' ? 'left-2' : 'right-2';
    return (
        <Button variant="secondary" iconOnly aria-label={direction === 'prev' ? 'Previous' : 'Next'} aria-disabled={disabled}
            className={`absolute top-1/2 -translate-y-1/2 ${position}`} onClick={() => { if (!disabled) onClick(); }}>
            <Icon className="w-5 h-5" aria-hidden="true" />
        </Button>
    );
}

/**
 * ←/→ for the whole dialog that holds `scope`, wherever focus is inside it —
 * Modal and BottomSheet open with focus on the header ×, outside the stage
 * (as `HubGalleryDialog`'s `useArrowKeys`). Keys aimed at the page behind are ignored.
 */
function useDialogArrowKeys(scope: RefObject<HTMLElement | null>, onArrow: (dir: -1 | 1) => void): void {
    const onArrowRef = useRef(onArrow);
    useEffect(() => { onArrowRef.current = onArrow; }, [onArrow]);
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            const root = scope.current?.closest('[role="dialog"]') ?? scope.current;
            if (root == null || !(e.target instanceof Node) || !root.contains(e.target)) return;
            if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return; // Alt+←/→ = browser back/forward
            if (e.key === 'ArrowLeft') { e.preventDefault(); onArrowRef.current(-1); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); onArrowRef.current(1); }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [scope]);
}

/**
 * The opened screenshot in the §4.29 viewer language: a `bg-media-well` stage
 * (dark in every scheme), 44px Prev / Next over its edges (`aria-disabled` at
 * either end so focus stays put), ←/→ keys anywhere inside the dialog, and a
 * live "N / M" count. Not lazy: the user asked for it.
 */
function ScreenshotViewer({ screenshots, index, gameName, onNav }: {
    screenshots: string[]; index: number; gameName: string; onNav: (i: number) => void;
}): JSX.Element {
    const url = screenshots[index];
    const last = screenshots.length - 1;
    const scope = useRef<HTMLDivElement>(null);
    useDialogArrowKeys(scope, (dir) => { const to = index + dir; if (to >= 0 && to <= last) onNav(to); });
    return (
        <div ref={scope} data-testid="screenshot-viewer" className="space-y-2">
            <div className="relative flex items-center justify-center aspect-video rounded-lg overflow-hidden bg-media-well">
                {url && <img src={url} alt={`${gameName} screenshot ${index + 1}`} className="max-w-full max-h-full object-contain"
                    decoding="async" {...screenshotSrcSetProps(url, VIEWER_SIZES)} />}
                <ViewerNav direction="prev" disabled={index === 0} onClick={() => onNav(index - 1)} />
                <ViewerNav direction="next" disabled={index === last} onClick={() => onNav(index + 1)} />
            </div>
            <p className="text-center text-sm text-muted" aria-live="polite">{index + 1} / {screenshots.length}</p>
        </div>
    );
}

/**
 * ROK-2344 (UX audit D2, §6.12): the lightbox is the shared overlay pair per
 * §4.4 / §4.29 — `Modal` at ≥1024px, `BottomSheet` below — instead of a
 * hand-built fixed overlay, so it gets the focus trap, dialog semantics and
 * focus return to the thumbnail. Escape, × and the backdrop close it.
 */
function Lightbox({ isOpen, gameName, onClose, ...viewer }: {
    isOpen: boolean; screenshots: string[]; index: number; gameName: string; onClose: () => void; onNav: (i: number) => void;
}): JSX.Element {
    const isDesktop = useMediaQuery(DESKTOP_MQ);
    const title = `${gameName} screenshots`;
    const content = isOpen ? <ScreenshotViewer gameName={gameName} {...viewer} /> : null;
    if (isDesktop) return <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="max-w-4xl">{content}</Modal>;
    return <BottomSheet isOpen={isOpen} onClose={onClose} title={title} maxHeight="95vh">{content}</BottomSheet>;
}

export function ScreenshotGallery({ screenshots, gameName }: ScreenshotGalleryProps) {
    const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
    const [failedUrls, setFailedUrls] = useState<Set<string>>(new Set());
    const handleError = useCallback((url: string) => { setFailedUrls((prev) => new Set(prev).add(url)); }, []);
    const close = useCallback(() => setLightboxIndex(null), []);
    const visibleScreenshots = screenshots.filter((url) => !failedUrls.has(url));

    if (visibleScreenshots.length === 0) return null;

    return (
        <>
            <div className="flex gap-3 overflow-x-auto p-1 -m-1" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
                {visibleScreenshots.map((url, i) => (
                    <button key={url} type="button" onClick={() => setLightboxIndex(i)} className="flex-shrink-0 rounded-lg overflow-hidden ring-2 ring-transparent hover:ring-success focus-visible:ring-success focus-visible:outline-none transition-all">
                        <img src={url} alt={`${gameName} screenshot ${i + 1}`} className="h-36 w-auto object-cover"
                            width={SCREENSHOT_INTRINSIC.width} height={SCREENSHOT_INTRINSIC.height} loading="lazy" decoding="async"
                            {...screenshotSrcSetProps(url, THUMB_SIZES)} onError={() => handleError(url)} />
                    </button>
                ))}
            </div>
            <Lightbox isOpen={lightboxIndex !== null} screenshots={visibleScreenshots} index={lightboxIndex ?? 0} gameName={gameName} onClose={close} onNav={setLightboxIndex} />
        </>
    );
}
