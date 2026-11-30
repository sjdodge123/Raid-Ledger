/**
 * Vendor chunk grouping for `vite build` (see vite.config.ts).
 *
 * Each key is an output chunk name, each value the npm packages whose modules
 * land in that chunk. An entry ending in `/` claims a whole npm scope. Chunk
 * names are load-bearing (bundle budgets key on them) — keep them stable.
 *
 * ROK-1366: only `node_modules` code may ever be assigned here. App modules
 * (e.g. src/sentry.ts) must stay in the default chunking, so their evaluation
 * order follows the source import graph (vite.manual-chunks.test.ts pins it).
 *
 * ROK-2388: the KEY ORDER is the claim order. Vite 8 builds with rolldown,
 * whose chunk groups capture a module's whole dependency closure
 * (`includeDependenciesRecursively`, default true). A `manualChunks` function
 * gives every group the same priority, so `calendar-vendor` took React itself
 * out of react-big-calendar's closure, and every page modulepreloaded the
 * calendar to get React. Each group now gets a priority from its position:
 * `react-vendor` claims React first, the others take what is left, and
 * the lazy `calendar-vendor` claims last.
 */
export const VENDOR_CHUNKS: Record<string, string[]> = {
  'react-vendor': ['react', 'react-dom', 'react-router-dom'],
  'query-vendor': ['@tanstack/react-query', 'zustand'],
  sentry: ['@sentry/'],
  socket: ['socket.io-client'],
  // Last: the only lazy group, and its closure is a utility grab-bag (lodash,
  // clsx, @babel/runtime…). Ranked lowest so an eager group never has to
  // import it for a shared dependency (scripts/bundle-never-eager.mjs guards it).
  'calendar-vendor': ['react-big-calendar'],
}

/** One rolldown `output.codeSplitting.groups` entry (rolldown's CodeSplittingGroup subset). */
export interface VendorChunkGroup {
  name: string
  test: (moduleId: string) => boolean
  priority: number
}

/** The `/node_modules/<pkg>/` (or `/node_modules/<scope>/`) segment to match. */
function packageSegment(pkg: string): string {
  return pkg.endsWith('/') ? `/node_modules/${pkg}` : `/node_modules/${pkg}/`
}

/**
 * Maps a module id to the vendor chunk whose packages it belongs to.
 *
 * @param moduleId - Absolute id of the module being bundled.
 * @returns The vendor chunk name, or `undefined` to use the default chunking.
 */
export function vendorChunkOf(moduleId: string): string | undefined {
  const id = moduleId.replace(/\\/g, '/')
  if (!id.includes('/node_modules/')) return undefined
  // Session Replay is dynamically imported after Sentry.init (src/lib/sentry-replay.ts);
  // forcing it into the eager `sentry` vendor chunk would undo that.
  if (id.includes('/node_modules/@sentry/replay')) return undefined
  for (const [chunk, pkgs] of Object.entries(VENDOR_CHUNKS)) {
    if (pkgs.some((pkg) => id.includes(packageSegment(pkg)))) return chunk
  }
  return undefined
}

/**
 * The rolldown chunk groups for `build.rolldownOptions.output.codeSplitting`.
 * Priority falls with each group's position in VENDOR_CHUNKS, so a module in
 * two groups' dependency closures (React is in all but `socket`) lands in the
 * earlier one.
 *
 * @returns One group per vendor chunk, highest priority first.
 */
export function vendorChunkGroups(): VendorChunkGroup[] {
  const names = Object.keys(VENDOR_CHUNKS)
  return names.map((name, index) => ({
    name,
    test: (moduleId: string) => vendorChunkOf(moduleId) === name,
    priority: (names.length - index) * 10,
  }))
}
