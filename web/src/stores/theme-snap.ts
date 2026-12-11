/**
 * Theme snap (ROK-2451): repaint the whole page in one frame on a theme switch.
 *
 * The global `* { transition-property: color, background-color, … }` rule in
 * index.css crossfades every element for 150 ms when `data-scheme` flips, but
 * the header and phone tab bar set an inline `transition: transform …` and so
 * snap at once — for ~150 ms the page looks half-repainted. While
 * `data-theme-switching` is on `<html>`, index.css turns every transition off,
 * so the new tokens land everywhere in the same frame. The marker is removed
 * after the next painted frame (two rAFs); by then no colour is changing, so
 * restoring the transitions starts nothing and hover/press feedback is
 * unaffected.
 */

export const THEME_SWITCHING_ATTR = 'data-theme-switching';

let pendingFrame: number | null = null;

/** Run `apply` (a theme write to `<html>`) with every CSS transition off for that frame. */
export function snapThemeSwitch(apply: () => void): void {
    const html = document.documentElement;
    html.setAttribute(THEME_SWITCHING_ATTR, '');
    try {
        apply();
    } finally {
        // Even if `apply` throws, the marker must clear or every transition stays off.
        scheduleClear(html);
    }
}

function scheduleClear(html: HTMLElement): void {
    if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
    pendingFrame = requestAnimationFrame(() => {
        pendingFrame = requestAnimationFrame(() => {
            pendingFrame = null;
            html.removeAttribute(THEME_SWITCHING_ATTR);
        });
    });
}
