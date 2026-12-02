/**
 * Radar (polar) chart chrome — on the theme's CSS variables only, like
 * `chart-chrome.ts`, which re-exports both constants.
 *
 * ROK-2346: kept in its own import-free module so a radar outside the
 * insights/analytics routes (the taste-profile radar) can use it without
 * importing `chart-chrome.ts`. Importing that module from another route moves
 * it out of the shared recharts chunk, which rolldown then names `BarChart`
 * and measures against the default lazy cap (the bundle-budget gate fails).
 */

/** Spread onto `<PolarGrid>` (radar charts). */
export const chartPolarGridProps = {
    stroke: 'var(--color-edge)',
} as const;

/** `tick` for `<PolarAngleAxis>` (radar charts); pass a `fontSize` alongside. */
export const chartPolarTick = {
    fill: 'var(--color-muted)',
} as const;
