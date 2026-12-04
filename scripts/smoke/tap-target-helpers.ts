/**
 * ROK-2344 — shared 44px tap-target assertions for the smoke suite.
 *
 * A pad target (`IconButton` default) is measured by its box; an overlay
 * target (`hitArea="overlay"`, `TOUCH_HIT_44`) by its `::before`, since the
 * box itself stays at the visual size on purpose. The overlay check needs the
 * mobile project's `pointer: coarse` emulation.
 */
import type { Locator } from '@playwright/test';
import { expect } from './base';

export const MIN_TAP = 44;

/** Fails naming the control and the axis that came up short. */
export async function expectTapTarget(control: Locator, name: string): Promise<void> {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    if (!box) throw new Error(`${name} has no bounding box`);
    expect(box.width, `${name} hit width`).toBeGreaterThanOrEqual(MIN_TAP);
    expect(box.height, `${name} hit height`).toBeGreaterThanOrEqual(MIN_TAP);
}

/**
 * Fails naming the control when its `::before` overlay is under 44px (or
 * absent), or when a tap just inside one of the overlay's corners (or at its
 * centre) lands on anything but the control — a neighbour's overlay painted
 * on top, or an `overflow-hidden` ancestor clipping it, would steal that tap.
 */
export async function expectOverlayTapTarget(control: Locator, name: string): Promise<void> {
    await expect(control).toBeVisible();
    const hit = await control.evaluate((el) => {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        const before = getComputedStyle(el, '::before');
        const width = parseFloat(before.width);
        const height = parseFloat(before.height);
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = width / 2 - 2; // 2px inside each edge of the overlay
        const dy = height / 2 - 2;
        const points = [[cx, cy], [cx - dx, cy - dy], [cx + dx, cy - dy], [cx - dx, cy + dy], [cx + dx, cy + dy]]
            .filter(([x = -1, y = -1]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
        const stolen = points.flatMap(([x = 0, y = 0]) => {
            const target = document.elementFromPoint(x, y);
            if (target && el.contains(target)) return [];
            const what = target ? `<${target.tagName.toLowerCase()}> "${target.getAttribute('aria-label') ?? target.textContent?.trim().slice(0, 30) ?? ''}"` : 'nothing';
            return [`(${Math.round(x)},${Math.round(y)}) → ${what}`];
        });
        return { width, height, checked: points.length, stolen, coarse: matchMedia('(pointer: coarse)').matches };
    });
    expect(hit.coarse, 'the mobile project emulates a touch (coarse) pointer').toBe(true);
    expect(hit.width, `${name} ::before hit width`).toBeGreaterThanOrEqual(MIN_TAP);
    expect(hit.height, `${name} ::before hit height`).toBeGreaterThanOrEqual(MIN_TAP);
    expect(hit.checked, `${name}: overlay points inside the viewport`).toBeGreaterThanOrEqual(1);
    expect(hit.stolen, `${name}: taps inside its 44px overlay that land on another element`).toEqual([]);
}
