/**
 * Game Time block editor smoke tests (ROK-1426).
 *
 * The bug this covers: the grid set `touch-action: none`, so touching it to
 * scroll painted cells and the settings page was effectively stuck on a phone.
 * The mobile project is the one that matters here, but the editor deliberately
 * runs the same path for a mouse, so the desktop cases assert the same rules.
 *
 * ROK-1569 AC4 split the surface by viewport, and ROK-1584 §7 moved the split
 * to 1024px (so the tablet project gets the phone shape too). At/above 1024px
 * `/profile/gaming/game-time` is still the seven-column `GameTimePanel`; below
 * it the page mounts the ONE-DAY phone editor
 * (`web/src/pages/profile/game-time-panel.tsx` →
 * `PhoneWeekCheckStep variant="profile"`), which renders the SAME
 * `SlotBlockLayer` for a single day and no `game-time-grid`. Every helper below
 * therefore resolves per project; the desktop assertions are untouched.
 *
 * ROK-1584 §3 also removed the ROK-1579 summary card: below 1024px the route
 * IS the drawer, so `openGameTime` no longer taps "Edit my week".
 */
// `base` re-exports `test` and `expect` only — `Page` is a Playwright type and
// comes from the package itself (importing it from `./base` type-errors, which
// nothing caught because no tsconfig covers `scripts/smoke`).
import type { Browser, Page } from '@playwright/test';
import { test, expect } from './base';
import { apiDelete, apiPost, getAdminToken } from './api-helpers';
import { signInContextAs, signInOnboardedMember } from './browser-session';
import { isMobile, isPhoneLayout } from './helpers';
import { expectOverlayTapTarget } from './tap-target-helpers';

const GRID = 'game-time-grid';
/** The phone editor's root — `PhoneWeekEditorCore.tsx:38`. */
const PHONE_EDITOR = 'phone-week-editor';
/** The phone editor's cell grid, and its scroll container — `DayBlockEditor.tsx`. */
const PHONE_GRID = 'phone-day-grid';
const LAYER = 'block-editor-layer';
/** Mirrors SELECTED_MIN_WIDTH in SlotBlockLayer.tsx. */
const SELECTED_MIN_WIDTH = 56;

/** A value that must exist — fails loudly, naming what was missing. */
function must<T>(value: T | null | undefined, label: string): T {
    if (value === null || value === undefined) throw new Error(`expected ${label}`);
    return value;
}

/*
 * Every test runs as a FRESH member seeded once per worker (ROK-1597), the way
 * `game-time-calendar.smoke.spec.ts` does it. This file used to run as the
 * shared smoke admin, whose saved week, signups and absences every other spec
 * in the same shard mutates — in GitHub shard 1/5 a sibling filled the admin's
 * Tuesday, so `createBlock`'s tap found no free cell, created nothing, and
 * "the steppers move the block bounds" failed 3/3 while passing 26/26 solo.
 * A fresh member has an empty template and no commitments, so every hour is
 * free. No case here exercises an admin-only control; the admin token is used
 * only to seed the member, sign the context in, and delete it afterwards
 * (which drops its game time and absences with it).
 */
let adminToken = '';
let memberId: number | null = null;

async function seedMember(browser: Browser): Promise<number> {
    const user = (await apiPost(adminToken, '/admin/test/seed-non-guild-user', { quietDms: true })) as { userId?: number };
    if (typeof user.userId !== 'number') throw new Error(`seed-non-guild-user: ${JSON.stringify(user)}`);
    memberId = user.userId; // claimed before anything can throw, so afterAll deletes it
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
        await signInOnboardedMember(await context.newPage(), user.userId);
    } finally {
        await context.close();
    }
    return user.userId;
}

test.beforeAll(async ({ browser }) => {
    adminToken = await getAdminToken();
    await seedMember(browser);
});

test.afterAll(async () => {
    if (memberId !== null) await apiDelete(adminToken, `/users/${memberId}`).catch(() => undefined);
    memberId = null;
});

test.beforeEach(async ({ page }) => {
    await signInContextAs(page.context(), must(memberId, 'beforeAll to have seeded a member'));
});

/** True when this project gets the one-day phone editor (ROK-1569 AC4). */
function onPhone(): boolean {
    return isPhoneLayout(test.info());
}

async function openGameTime(page: Page): Promise<void> {
    // Wait for the viewer's week itself, not just a grid. On desktop
    // `GameTimePanel` gets `enabled={isAuthenticated}`, and a DISABLED query is
    // not `isLoading` (TanStack v5), so before `/auth/me` lands the panel renders
    // a measured, editable grid over an empty week. Once auth lands the query
    // starts, the spinner replaces the grid, and a block tapped on that first
    // grid loses its selection (it lives in `useBlockEditor`, inside the grid)
    // — the inspector never appears. Registered before `goto` so a fast
    // response is not missed; the grid asserted below is then the loaded one.
    const week = page.waitForResponse(
        (r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/users/me/game-time'),
        { timeout: 15_000 },
    );
    await page.goto('/profile/gaming/game-time');
    expect((await week).status(), 'GET /users/me/game-time').toBe(200);
    if (onPhone()) {
        // ROK-1584 §3: the route MOUNTS the "My game time" drawer — there is no
        // card and no "Edit my week" to tap, and the page's own h1 below the
        // desktop breakpoint is the profile shell's "My Settings", so the sheet
        // is the readiness signal.
        await expect(page.getByTestId('game-time-check-sheet')).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId('profile-game-time-edit')).toHaveCount(0);
    } else {
        await expect(page.getByRole('heading', { name: 'My Game Time' })).toBeVisible({ timeout: 15_000 });
    }
    await expect(page.getByTestId(onPhone() ? PHONE_EDITOR : GRID)).toBeVisible();
}

/**
 * The editor only mounts once the grid has been measured.
 *
 * The day targets are sized from the measured row height (the phone editor's
 * rows are `1fr`, so that height only exists after layout — `DayBlockEditor`'s
 * ResizeObserver). A click dispatched before the measure lands would fall
 * through to the cell underneath, which has no handler, so wait for a real box.
 */
async function waitForLayer(page: Page): Promise<void> {
    await expect(page.getByTestId(LAYER)).toBeAttached({ timeout: 10_000 });
    await expect
        .poll(
            async () => (await page.locator('[data-testid^="slot-day-target-"]').first().boundingBox())?.height ?? 0,
            { timeout: 10_000, message: 'the block layer never measured a row height' },
        )
        .toBeGreaterThan(0);
}

/**
 * The test id of a cell that is free to tap: not locked, and not already under a
 * block. Both matter. A tap on a committed/blocked hour is deliberately a no-op,
 * and other specs in the suite hand the admin committed hours via signups.
 *
 * Returns an id rather than a point on purpose. Reading a rect here and clicking
 * those raw coordinates later leaves a window in which the page can shift under
 * the click — which is how this went flaky in the full parallel suite while
 * passing 15/15 solo. Clicking the locator re-resolves the box in the browser.
 *
 * The phone editor's cells are `phone-cell-<day>-<hour>` and carry no
 * `data-status`: it edits the viewer's own TEMPLATE only
 * (`phone-week-check.helpers.ts::toTemplateSlots`), so there are no
 * committed/blocked hours on it to skip.
 */
async function freeCellTestId(page: Page, day?: number): Promise<string> {
    const base = onPhone() ? 'phone-cell-' : 'cell-';
    const prefix = day === undefined ? base : `${base}${day}-`;
    const id = await page.evaluate((cellPrefix: string) => {
        const blocks = Array.from(document.querySelectorAll('[data-testid^="slot-block-"]'))
            .map((b) => b.getBoundingClientRect());
        const covered = (r: DOMRect): boolean => blocks.some((b) =>
            r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top);

        for (const cell of Array.from(document.querySelectorAll(`[data-testid^="${cellPrefix}"]`))) {
            // Interactive grids blank `available` so the block layer owns that
            // fill, so 'inactive' here means "not committed and not blocked".
            if (!cellPrefix.startsWith('phone-') && (cell as HTMLElement).dataset.status !== 'inactive') continue;
            const r = cell.getBoundingClientRect();
            if (r.width === 0 || r.height === 0 || covered(r)) continue;
            const testId = (cell as HTMLElement).dataset.testid;
            if (testId) return testId;
        }
        return null;
    }, prefix);
    expect(id, `no free cell to tap under "${prefix}" — every visible hour is locked or blocked`).not.toBeNull();
    return must(id, `a free cell under "${prefix}"`);
}

/**
 * Re-check, right before the tap and after scrolling, that `id` is still a free
 * cell: on screen with a real box, not locked (desktop `data-status`), not under
 * a block, and that the topmost element at its centre is the cell or the day
 * target that owns taps — never a block, the inspector or an overlay. Returns
 * null when free, else the reason, so the failure names the cell instead of
 * surfacing later as a missing inspector.
 */
async function cellBlocker(page: Page, id: string): Promise<string | null> {
    return page.evaluate((testId: string) => {
        const cell = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
        if (!cell) return 'it is not in the DOM';
        if (!testId.startsWith('phone-') && cell.dataset.status !== 'inactive') {
            return `its data-status is "${cell.dataset.status ?? ''}", not "inactive"`;
        }
        const r = cell.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return 'it has no box';
        const block = Array.from(document.querySelectorAll('[data-testid^="slot-block-"]')).find((b) => {
            const o = b.getBoundingClientRect();
            return r.left < o.right && r.right > o.left && r.top < o.bottom && r.bottom > o.top;
        });
        if (block) return `it is under ${block.getAttribute('data-testid') ?? 'a block'}`;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!top) return 'its centre is off screen';
        const owner = top.closest('[data-testid]');
        const ownerId = owner?.getAttribute('data-testid') ?? '';
        if (owner === cell || ownerId.startsWith('slot-day-target-') || ownerId === 'block-editor-layer') return null;
        return `its centre is covered by ${ownerId ? `[data-testid="${ownerId}"]` : `<${top.tagName.toLowerCase()}>`}`;
    }, id);
}

/**
 * Phone only: page the strip until a day with NO block is on screen and return
 * one of its free cells. Every day in the test template can hold blocks, so
 * this is the phone counterpart of the desktop "column with no block" scan.
 */
async function emptyDayCellOnPhone(page: Page): Promise<string | null> {
    for (let d = 0; d < 7; d++) {
        await page.getByTestId(`phone-week-strip-day-${d}`).click();
        await expect(page.getByTestId(`phone-week-strip-day-${d}`)).toHaveAttribute('aria-current', 'date');
        if ((await page.locator(`[data-testid^="slot-block-${d}-"]`).count()) > 0) continue;
        return freeCellTestId(page);
    }
    return null;
}

/**
 * Drop a block and return ITS OWN test id. Tests must NOT assume the grid already
 * has one: the local demo DB has seeded availability and CI's fresh DB has none,
 * so anything keyed off an existing block passes locally and fails in CI with
 * "element(s) not found".
 *
 * The id is read back off the selection rather than composed from the day,
 * because the chosen day may already hold a block elsewhere in the column —
 * `slot-block-${day}-` would then match two and trip strict mode.
 */
async function createBlock(page: Page, day?: number): Promise<string> {
    // force: the day target sits above the cell and is the real recipient, so the
    // hit-target check would reject the cell as intercepted. The point is still
    // taken from the cell's live box immediately before dispatch.
    //
    // ROK-1579: the phone's day is its own scroll container, so an hour below the
    // fold has to be scrolled to first — `force` skips the actionability checks
    // that would otherwise have waited for it to be in view.
    const cellId = await freeCellTestId(page, day);
    const cell = page.getByTestId(cellId);
    await cell.scrollIntoViewIfNeeded();
    expect(await cellBlocker(page, cellId), `cell ${cellId} is not free to tap`).toBeNull();
    await cell.click({ force: true });

    // A new block is auto-selected, so the inspector proves the tap landed —
    // on both editors: `GameTimeGrid.tsx` and the phone's `DayBlockEditor.tsx`
    // (ROK-1569) mount the same `SelectedBlockInspector`.
    await expect(page.getByTestId('selected-block-inspector')).toBeVisible();
    const created = page.locator('[data-testid^="slot-block-"][data-selected="true"]');
    await expect(created).toHaveCount(1);
    const id = await created.getAttribute('data-testid');
    expect(id).not.toBeNull();
    return must(id, 'the created block\'s data-testid');
}

/**
 * Page the phone editor to a day that holds NO block, and return it.
 *
 * A tap two hours above an existing block merges into it, which would leave the
 * block count unchanged for a legitimate reason — the seven-column test avoids
 * that by choosing an empty column, and one day is on screen at a time here.
 */
async function openEmptyPhoneDay(page: Page): Promise<number> {
    for (let day = 0; day < 7; day++) {
        const pick = page.getByTestId(`phone-week-strip-day-${day}`);
        await pick.click();
        await expect(pick).toHaveAttribute('aria-current', 'date');
        if ((await page.locator('[data-testid^="slot-block-"]').count()) === 0) return day;
    }
    throw new Error('every day of the week already holds a block — no empty day to tap');
}

/**
 * A finger drag straight up the screen, dispatched through CDP.
 *
 * Playwright's `touchscreen` only taps and a wheel is not a finger — what is
 * under test is what the BROWSER does with a touch gesture on a `touch-action:
 * pan-y` surface, so the gesture has to be real touch input. A frame is awaited
 * between moves (never a `sleep`) so the compositor sees a pan and not a jump.
 * Chromium-only, which is what both smoke projects run.
 */
async function touchDragUp(page: Page, x: number, fromY: number, distance: number): Promise<void> {
    const cdp = await page.context().newCDPSession(page);
    const nextFrame = (): Promise<void> =>
        page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); }));
    try {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: fromY }] });
        const steps = 10;
        for (let i = 1; i <= steps; i++) {
            await cdp.send('Input.dispatchTouchEvent', {
                type: 'touchMove', touchPoints: [{ x, y: fromY - (distance * i) / steps }],
            });
            await nextFrame();
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
        await cdp.detach();
    }
}

test.describe('Game Time blocks — scrolling (ROK-1426)', () => {
    test('the grid never captures touch gestures', async ({ page }) => {
        await openGameTime(page);
        await waitForLayer(page);

        // The regression itself: this was 'none', which is what broke scrolling.
        // On the phone the cells live in `HourGrid`, which is the element
        // carrying the touch-action (`DayBlockEditor.tsx::HourGrid`); it has no testid
        // of its own, so it is reached as a cell's parent.
        const surface = onPhone()
            ? page.locator('[data-testid^="phone-cell-"]').first().locator('xpath=..')
            : page.getByTestId(GRID);
        const touchAction = await surface.evaluate((el) => getComputedStyle(el).touchAction);
        expect(touchAction).toBe('pan-y');
    });

    test('every day target stays scroll-through', async ({ page }) => {
        await openGameTime(page);
        await waitForLayer(page);

        // Seven columns on desktop; the phone editor passes `days={[dayOfWeek]}`
        // to the same layer (`DayBlockEditor.tsx:54`), so exactly one target.
        const expected = onPhone() ? 1 : 7;
        const targets = page.locator('[data-testid^="slot-day-target-"]');
        await expect(targets).toHaveCount(expected);
        const actions = await targets.evaluateAll(
            (els) => els.map((el) => getComputedStyle(el).touchAction),
        );
        expect(actions).toEqual(Array(expected).fill('pan-y'));
    });

    /**
     * ROK-1579 replaces the old "the PAGE still scrolls" phone case. The editor
     * now lives in a bottom drawer, and `bottom-sheet.tsx:50` sets
     * `body.overflow = hidden` while it is open — the page CANNOT scroll, so the
     * old assertion could only ever have passed by accident. What matters in the
     * drawer is the same promise one level down: the profile's 9am–1am range
     * cannot fit 17 rows at the 44px touch target, so the DAY scrolls (rather
     * than squeezing its rows to ~19px and then collapsing to nothing under the
     * absence panel — the defect), and dragging inside it paints nothing.
     */
    test('a drag inside the grid scrolls the day rather than painting on it', async ({ page }) => {
        test.skip(!isMobile(test.info()), 'Touch-scroll behaviour is mobile-specific');
        // Each band resolves as `expanded = choice ?? auto` (`useWindowBand`,
        // `use-profile-window.ts`). Auto opens a band whenever an available hour
        // in the signed-in user's saved week falls outside the fitted window. The
        // member is fresh now (ROK-1597), but the pin keeps this test independent
        // of whatever an earlier case in this worker left saved (a tap would
        // otherwise CLOSE an auto-opened band). A stored choice outranks auto, so both bands
        // are pinned: earlier open, because the overflow below needs the morning,
        // and later shut, because the 1 AM–6 AM band would turn 19 cells into 24.
        // The key mirrors PROFILE_WINDOW_KEY in `phone-window.helpers.ts`.
        await page.addInitScript(() => {
            localStorage.setItem('rl.gameTime.profileWindow', JSON.stringify({ earlier: true, later: false }));
        });
        await openGameTime(page);
        await waitForLayer(page);
        // A day with nothing on it: a pointer-down ON a block selects it
        // (`use-block-editor.ts::beginBlock`), which would open the inspector and
        // make "painted nothing" unprovable.
        await openEmptyPhoneDay(page);

        // The profile window is FITTED (only the rows that fit, ending at 1 AM), so
        // the day overflows its box only once the morning is revealed. The stored
        // choice reveals it. The toggle must render, since the band it holds back
        // is what overflows.
        await expect(
            page.getByTestId('phone-week-show-earlier'),
            '"Show earlier" is not open: the stored band choice did not take effect',
        ).toHaveAttribute('aria-expanded', 'true');
        // PROFILE_HOURS wraps 6 AM → 5 AM (24 rows, ROK-1584). "Show earlier"
        // reveals 6 AM–6 PM (12) on top of the fitted 6 PM–1 AM base (7) = 19;
        // the 1 AM–6 AM band stays behind "Show later".
        await expect(page.locator('[data-testid^="phone-cell-"]')).toHaveCount(19, { timeout: 10_000 });

        const grid = page.getByTestId(PHONE_GRID);
        // The layout contract: rows never go under the touch target, and the full
        // day therefore overflows its box inside the drawer.
        const rowHeight = (await page.locator('[data-testid^="phone-cell-"]').first().boundingBox())!.height;
        expect(rowHeight, 'the hour rows are below the 44px touch target').toBeGreaterThanOrEqual(43.5);
        const overflow = await grid.evaluate((el) => el.scrollHeight - el.clientHeight);
        expect(overflow, 'the day does not overflow its box — there is nothing to scroll').toBeGreaterThan(1);

        // A finger drag up the middle of the day. It must not leave a block
        // behind: the editor drops a pending tap the moment the pointer moves
        // past its slop (`use-block-editor.ts::handleMove`), and the browser
        // cancels the pointer outright once it takes the gesture to scroll.
        await expect(page.locator('[data-testid^="slot-block-"]')).toHaveCount(0);
        const box = (await grid.boundingBox())!;
        await touchDragUp(page, box.x + box.width / 2, box.y + box.height - 10, box.height - 20);
        await expect(page.locator('[data-testid^="slot-block-"]')).toHaveCount(0);
        await expect(page.getByTestId('selected-block-inspector')).toHaveCount(0);

        // ...and the scroll it produced landed on the DAY, never on the page —
        // the drawer has the body locked, so a grid that did not scroll would
        // leave the hours below the fold unreachable.
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 300);
        await expect
            .poll(() => grid.evaluate((el) => el.scrollTop), {
                message: 'the day grid never scrolled — its hours below the fold are unreachable',
            })
            .toBeGreaterThan(0);
        expect(await page.evaluate(() => window.scrollY), 'the page scrolled behind the drawer').toBe(0);
    });
});

test.describe('Game Time blocks — editing', () => {
    test('a tap on empty space creates a block, and it can be removed again', async ({ page }) => {
        await openGameTime(page);
        await waitForLayer(page);

        // Must be a column with NO block: tapping beside one merges into it and
        // the count would legitimately stay the same. The cell must also be
        // unlocked, since a tap on a committed/blocked hour does nothing. The
        // phone shows one day at a time, so it pages through the strip until a
        // day without a block is on screen (`existing` is re-read for that day).
        const cellId = onPhone()
            ? await emptyDayCellOnPhone(page)
            : await page.evaluate(() => {
                for (let d = 0; d < 7; d++) {
                    if (document.querySelector(`[data-testid^="slot-block-${d}-"]`)) continue;
                    const cell = document.querySelector(`[data-testid^="cell-${d}-"][data-status="inactive"]`);
                    const testId = (cell as HTMLElement | null)?.dataset.testid;
                    if (testId) return testId;
                }
                return null;
            });
        expect(cellId).not.toBeNull();
        const freeId = must(cellId, 'a free cell in a column with no block');
        const existingNow = await page.locator('[data-testid^="slot-block-"]').count();
        const cell = page.getByTestId(freeId);
        // ROK-1579: the phone's day scrolls inside the drawer — `force` skips the
        // actionability checks, so an hour below the fold must be brought up first.
        await cell.scrollIntoViewIfNeeded();
        expect(await cellBlocker(page, freeId), `cell ${freeId} is not free to tap`).toBeNull();
        await cell.click({ force: true });

        await expect(page.getByTestId('selected-block-inspector')).toBeVisible();
        await expect(page.locator('[data-testid^="slot-block-"]')).toHaveCount(existingNow + 1);

        await page.getByTestId('remove-block').click();
        await expect(page.getByTestId('selected-block-inspector')).toBeHidden();
        await expect(page.locator('[data-testid^="slot-block-"]')).toHaveCount(existingNow);
    });

    // The phone half of the test above (ROK-1569): one day is on screen, so the
    // tap has to land on THAT day's column and nowhere else.
    test('a tap on an empty hour creates a block on the day the phone editor is showing', async ({ page }) => {
        test.skip(!onPhone(), 'Phone-only — the one-day editor (ROK-1569 AC4)');
        await openGameTime(page);
        await waitForLayer(page);

        const day = await openEmptyPhoneDay(page);
        const id = await createBlock(page);

        // Names the day, so this fails if the tap landed in another column
        // rather than merely if something rendered.
        expect(id).toMatch(new RegExp(`^slot-block-${day}-`));
        await expect(page.locator('[data-testid^="slot-block-"]')).toHaveCount(1);
    });

    // This was `fixme` for a "block renders 311px wide" defect that did not exist:
    // the layer's old testid was `slot-block-layer`, so `^="slot-block-"` matched
    // the full-width container before any block and the test compared the layer
    // against a block. The layer is now `block-editor-layer`; the prefix means a
    // block and nothing else.
    test('selecting a block reveals its handles and never shrinks it', async ({ page }) => {
        await openGameTime(page);
        await waitForLayer(page);

        const block = page.getByTestId(await createBlock(page));
        // Created blocks arrive selected; deselect (the inspector's Done, on
        // both editors) to measure the resting width.
        await page.getByTestId('deselect-block').click();
        await expect(block).not.toHaveAttribute('data-selected', 'true');
        await expect(block).toBeVisible();
        const restingWidth = (await block.boundingBox())!.width;

        await block.click();
        await expect(block).toHaveAttribute('data-selected', 'true');
        await expect(page.locator('[data-testid^="slot-handle-start-"]')).toHaveCount(1);
        await expect(page.locator('[data-testid^="slot-handle-end-"]')).toHaveCount(1);

        // A selected block has to clear a fingertip, so it grows to
        // SELECTED_MIN_WIDTH on a narrow mobile column (36px -> 56px) and stays
        // put where the column is already wider (desktop is 114px, and the
        // phone editor's single column is the whole sheet). Never a shrink,
        // either way. Polled because width is transitioned.
        const expected = Math.max(restingWidth, SELECTED_MIN_WIDTH);
        await expect
            .poll(async () => Math.round((await block.boundingBox())!.width))
            .toBe(Math.round(expected));

        await page.getByTestId('remove-block').click();
    });

    // Regression: statically placed, the inspector rendered at y=733 in a 727px
    // mobile viewport -- every control below the fold, with no cue. The stepper
    // is meant to be the precise AND accessible path, so it has to be on screen.
    test('the inspector is on screen once a block is selected', async ({ page }) => {
        await openGameTime(page);
        await waitForLayer(page);

        // Creating a block selects it, which is what opens the inspector.
        await createBlock(page);
        const inspector = page.getByTestId('selected-block-inspector');

        const box = (await inspector.boundingBox())!;
        const viewportHeight = page.viewportSize()!.height;
        const position = await inspector.evaluate((el) => getComputedStyle(el).position);

        // Pinned on both, so selecting a block never puts its own controls out of
        // reach: in flow it landed at y=733 in a 727px mobile viewport, and at
        // 681-771 in a 720px desktop window, which cut off both steppers.
        expect(position).toBe('sticky');
        expect(box.y).toBeGreaterThanOrEqual(0);

        // Mobile must additionally clear the fixed h-14 (56px) bottom tab bar,
        // which desktop does not have.
        const floor = isPhoneLayout(test.info()) ? 56 : 0;
        expect(box.y + box.height).toBeLessThanOrEqual(viewportHeight - floor);

        await page.getByTestId('remove-block').click();
    });

    // The block layer covers the cells, so a cell's own onPointerEnter stops
    // firing while editing -- which silently killed both the hover tooltip and
    // the hover glow. Hover is reported from the layer instead.
    test('hovering the grid still shows the tooltip and the glow while editing', async ({ page }) => {
        test.skip(isPhoneLayout(test.info()), 'Hover is a mouse affordance');
        await openGameTime(page);
        await waitForLayer(page);

        const tooltip = page.getByTestId('game-time-hover-tooltip');
        await expect(tooltip).toHaveCount(0);

        // Hover a day column, over the layer -- not a cell, which is underneath it.
        const target = page.getByTestId('slot-day-target-2');
        const box = (await target.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

        // Names the actual cell, so this fails if the coordinate maths is wrong
        // rather than merely if something rendered.
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toHaveText(/^Tuesday \d{1,2} (AM|PM) – \d{1,2} (AM|PM)/);

        // The glow is painted as the grid's background, so it proves the hover
        // reached useHoverGlow and not just the tooltip.
        await expect
            .poll(async () => page.getByTestId(GRID).evaluate((el) => el.style.background))
            .toContain('radial-gradient');

        // Leaving the grid clears it.
        await page.mouse.move(box.x + box.width / 2, box.y - 200);
        await expect(tooltip).toHaveCount(0);
    });

    test('the steppers move the block bounds without dragging', async ({ page }) => {
        await openGameTime(page);
        await waitForLayer(page);

        // The phone editor shows ONE day, so a fixed Tuesday target only exists on
        // Tuesdays (it failed on CI every other weekday). Page the strip to an empty
        // day on the phone; desktop shows all seven and keeps Tuesday.
        const day = onPhone() ? await openEmptyPhoneDay(page) : 2;
        // Through the CELL's locator, not a point taken from the day target's box:
        // the phone's day target now spans the whole SCROLLABLE day (ROK-1579), so
        // a third of the way down it can sit below the fold, and `page.mouse.click`
        // — unlike a locator click — never scrolls anything into view.
        await createBlock(page, day);
        await expect(page.getByTestId('selected-block-inspector')).toBeVisible();

        // ROK-2344: the 24px stepper chip carries a 44px touch overlay
        // (`hitArea="overlay"`), so its box stays 24px — measure the `::before`
        // and that no neighbour takes a tap inside it. Touch (mobile project) only.
        if (isMobile(test.info())) await expectOverlayTapTarget(page.getByTestId('end-later'), 'end-later stepper');
        const endBefore = await page.getByTestId('end-value').textContent();
        await page.getByTestId('end-later').click();
        await expect(page.getByTestId('end-value')).not.toHaveText(endBefore ?? '');

        await page.getByTestId('remove-block').click();
    });
});

/**
 * Reveal the away form (ROK-1585).
 *
 * Desktop: the D1 "I'm away" card under the week card is always open — there
 * is no toggle any more (the red "Absence" button is gone). Phone/tablet: the
 * drawer's `away-entry` row SWAPS the body for the stacked `AwayPanel`.
 * Either way the returned locator is the panel the form lives in.
 */
async function openAbsenceForm(page: Page): Promise<import('@playwright/test').Locator> {
    if (!onPhone()) {
        await expect(page.getByRole('button', { name: 'Absence', exact: true })).toHaveCount(0);
        const card = page.getByTestId('profile-away-card');
        await card.scrollIntoViewIfNeeded();
        const panel = card.getByTestId('away-panel');
        await expect(panel).toHaveAttribute('data-layout', 'inline');
        return panel;
    }
    await page.getByTestId('away-entry').click();
    const panel = page.getByTestId('away-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('data-layout', 'stacked');
    return panel;
}

/**
 * The inclusive span, read where each layout shows it: the submit label on both
 * ("Add absence · 2 days"), plus the stacked form's own `absence-span` line.
 */
async function expectSpan(page: Page, span: string): Promise<void> {
    await expect(page.getByTestId('absence-submit'))
        .toHaveText(span ? `Add absence · ${span}` : 'Add absence');
    if (onPhone()) await expect(page.getByTestId('absence-span')).toHaveText(span);
}

test.describe('Game Time absences — mobile form (ROK-1426)', () => {
    test('presets fill the range and report an inclusive day count', async ({ page }) => {
        await openGameTime(page);

        await openAbsenceForm(page);
        await page.getByTestId('absence-submit').scrollIntoViewIfNeeded();
        await expect(page.getByTestId('absence-submit')).toBeVisible();

        // Submit stays gated until there is a valid range.
        await expect(page.getByTestId('absence-submit')).toBeDisabled();

        await page.getByTestId('absence-pick-weekend').click();
        await expectSpan(page, '2 days');
        await expect(page.getByTestId('absence-submit')).toBeEnabled();

        await page.getByTestId('absence-pick-next-week').click();
        await expectSpan(page, '7 days');

        // Custom clears both dates and re-gates submit.
        await page.getByTestId('absence-pick-custom').click();
        await expectSpan(page, '');
        await expect(page.getByTestId('absence-submit')).toBeDisabled();
    });

    test('the date fields share one row and split the panel width', async ({ page }) => {
        test.skip(!isMobile(test.info()), 'Mobile layout assertion');
        await openGameTime(page);

        // ROK-1585 stacked form: From · To side by side (`grid-cols-2`), each
        // half the panel — neither squeezed nor spilling past its edge.
        const panel = await openAbsenceForm(page);
        const from = panel.getByTestId('away-from');
        const to = panel.getByTestId('away-to');
        await expect(from).toBeVisible();
        await expect(to).toBeVisible();

        const panelBox = (await panel.boundingBox())!;
        const fromBox = (await from.boundingBox())!;
        const toBox = (await to.boundingBox())!;
        expect(Math.abs(toBox.y - fromBox.y), 'From and To should share a row').toBeLessThanOrEqual(1);
        expect(toBox.x).toBeGreaterThanOrEqual(fromBox.x + fromBox.width - 1);
        for (const [name, box] of [['From', fromBox], ['To', toBox]] as const) {
            expect(box.width, `${name} is narrower than 40% of the panel`).toBeGreaterThanOrEqual(panelBox.width * 0.4);
            expect(box.height, `${name} is under the 44px touch target`).toBeGreaterThanOrEqual(44);
            expect(box.x + box.width, `${name} spills past the panel`).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
        }
    });
});
