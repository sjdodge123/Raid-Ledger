/**
 * Swap row `index` with its neighbour in `dir`; out-of-range is a no-op (same array).
 *
 * Lives outside `arrange/` so a non-arrange caller (the session-note editor) does not pull
 * the arrange lazy chunk into its own (design-system 4.28 "Chunks"). `arrange-draft`
 * re-exports it for the arrange list and the design-system demo.
 */
export function moveRow<R>(rows: readonly R[], index: number, dir: -1 | 1): readonly R[] {
    const to = index + dir;
    const a = rows[index];
    const b = rows[to];
    if (a === undefined || b === undefined) return rows;
    const next = rows.slice();
    next[index] = b;
    next[to] = a;
    return next;
}
