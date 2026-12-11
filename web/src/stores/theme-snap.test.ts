/**
 * ROK-2451 — a theme switch repaints the whole page in one frame.
 * `snapThemeSwitch` marks <html> with `data-theme-switching` (index.css turns
 * every transition off under it) and clears it after the next painted frame.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../lib/api-client', () => ({
    updatePreference: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../hooks/use-auth', () => ({
    getAuthToken: vi.fn().mockReturnValue(null),
}));

import { snapThemeSwitch, THEME_SWITCHING_ATTR } from './theme-snap';

/** Manual rAF queue so each frame is stepped explicitly. */
let frames: Array<FrameRequestCallback | null> = [];
function runFrame(): void {
    const due = frames;
    frames = [];
    for (const cb of due) cb?.(performance.now());
}
const html = () => document.documentElement;

beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb) - 1);
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id] = null; });
    html().removeAttribute(THEME_SWITCHING_ATTR);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('snapThemeSwitch', () => {
    it('holds the marker while the theme is written and clears it after the next painted frame', () => {
        let markedDuringApply = false;
        snapThemeSwitch(() => {
            markedDuringApply = html().hasAttribute(THEME_SWITCHING_ATTR);
        });
        expect(markedDuringApply).toBe(true);
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(true);
        runFrame();
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(true);
        runFrame();
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(false);
    });

    it('a second switch in the same frame keeps the marker until its own frame has painted', () => {
        snapThemeSwitch(() => {});
        runFrame();
        snapThemeSwitch(() => {});
        runFrame();
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(true);
        runFrame();
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(false);
    });

    it('a throwing apply still clears the marker after two frames and rethrows', () => {
        expect(() => snapThemeSwitch(() => { throw new Error('boom'); })).toThrow('boom');
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(true);
        runFrame();
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(true);
        runFrame();
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(false);
    });
});

describe('theme store — OS light/dark change (ROK-2451)', () => {
    const originalMatchMedia = window.matchMedia;
    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        localStorage.clear();
        vi.resetModules();
    });

    it('marks <html> while it applies the new OS scheme, then clears the marker', async () => {
        let osDark = true;
        const listeners: Array<() => void> = [];
        window.matchMedia = ((query: string) => ({
            get matches() { return query.includes('dark') && osDark; },
            media: query,
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: (_: string, cb: () => void) => { listeners.push(cb); },
            removeEventListener: () => {},
            dispatchEvent: () => false,
        })) as unknown as typeof window.matchMedia;
        localStorage.setItem('raid_ledger_theme_mode', 'auto');
        vi.resetModules();
        await import('./theme-store');
        runFrame();
        runFrame();
        expect(html().getAttribute('data-scheme')).toBe('dark');
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(false);

        osDark = false;
        for (const cb of listeners) cb();

        expect(html().getAttribute('data-scheme')).toBe('light');
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(true);
        runFrame();
        runFrame();
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(false);
    });

    it('a manual pick through setMode marks <html> while it applies, then clears the marker', async () => {
        localStorage.setItem('raid_ledger_theme_mode', 'dark');
        vi.resetModules();
        const { useThemeStore } = await import('./theme-store');
        runFrame();
        runFrame();
        expect(html().getAttribute('data-scheme')).toBe('dark');
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(false);

        useThemeStore.getState().setMode('light');

        expect(html().getAttribute('data-scheme')).toBe('light');
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(true);
        runFrame();
        runFrame();
        expect(html().hasAttribute(THEME_SWITCHING_ATTR)).toBe(false);
    });
});
