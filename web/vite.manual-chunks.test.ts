import { describe, it, expect } from 'vitest'
import { fileURLToPath } from 'node:url'
import { vendorChunkGroups, vendorChunkOf, VENDOR_CHUNKS } from './vite.manual-chunks'

/**
 * ROK-1366: the production bundle ran Sentry.init before the magic-link
 * fragment strip because src/sentry.ts was split out of the entry chunk. App
 * modules must never be claimed by a vendor group; vendor groups claim only
 * their packages under node_modules.
 */
const app = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url))
const nm = (pkgPath: string): string => `/repo/node_modules/${pkgPath}`

describe('ROK-1366: vendorChunkOf keeps app code out of vendor chunks', () => {
    it.each([
        './src/sentry.ts',
        './src/lib/magic-link-capture.ts',
        './src/lib/magic-link.ts',
        './src/lib/sentry-scrub.ts',
        './src/lib/sentry-scrub-events.ts',
        './src/main.tsx',
    ])('leaves the app module %s to the default chunking', (rel) => {
        expect(vendorChunkOf(app(rel)), `${rel} was assigned to a vendor chunk`).toBeUndefined()
    })

    it('does not treat an app path that merely mentions node_modules as vendor code', () => {
        expect(vendorChunkOf('/repo/web/src/node_modules-sentry/@sentry/x.ts')).toBeUndefined()
    })

    it.each([
        '@sentry/react/build/esm/index.js',
        '@sentry/browser/build/npm/esm/index.js',
        '@sentry/core/build/esm/tracing/errors.js',
        '@sentry/browser-utils/build/esm/metrics/instrument.js',
    ])('puts every @sentry package (%s) in the sentry chunk', (pkgPath) => {
        expect(vendorChunkOf(nm(pkgPath))).toBe('sentry')
    })

    it.each([
        '@sentry/replay/build/npm/esm/index.js',
        '@sentry/replay-canvas/build/npm/esm/index.js',
    ])('leaves Session Replay (%s) out of the eager sentry chunk — it is lazy-loaded', (pkgPath) => {
        expect(vendorChunkOf(nm(pkgPath))).toBeUndefined()
    })

    it('matches whole package segments only', () => {
        expect(vendorChunkOf(nm('@sentry-internal/feedback/index.js'))).toBeUndefined()
        expect(vendorChunkOf(nm('react-big-calendar/lib/index.js'))).toBe('calendar-vendor')
        expect(vendorChunkOf(nm('react/index.js'))).toBe('react-vendor')
        expect(vendorChunkOf('C:\\repo\\node_modules\\@sentry\\react\\index.js')).toBe('sentry')
    })

    it('leaves date-fns to the default chunking, out of calendar-vendor (ROK-2384)', () => {
        expect(vendorChunkOf(nm('date-fns/format.js'))).toBeUndefined()
        expect(vendorChunkOf(nm('date-fns/locale/en-US.js'))).toBeUndefined()
        expect(VENDOR_CHUNKS['calendar-vendor']).toEqual(['react-big-calendar'])
    })

    it('keeps the vendor chunk names stable (bundle budgets key on them)', () => {
        expect(Object.keys(VENDOR_CHUNKS)).toEqual([
            'react-vendor',
            'query-vendor',
            'sentry',
            'socket',
            'calendar-vendor',
        ])
    })
})

/**
 * ROK-2388: rolldown chunk groups pull in each captured module's dependency
 * closure. With equal priorities `calendar-vendor` claimed React out of
 * react-big-calendar's closure, so the calendar chunk was modulepreloaded on
 * every page. React's group must outrank every group whose closure has React.
 */
describe('ROK-2388: vendorChunkGroups claims React before the calendar', () => {
    const groups = vendorChunkGroups()
    const group = (name: string) => {
        const found = groups.find((g) => g.name === name)
        if (!found) throw new Error(`no ${name} group`)
        return found
    }

    it('emits one group per vendor chunk, in VENDOR_CHUNKS order', () => {
        expect(groups.map((g) => g.name)).toEqual(Object.keys(VENDOR_CHUNKS))
    })

    it('gives react-vendor a higher priority than every other group', () => {
        const react = group('react-vendor').priority
        for (const g of groups.filter((x) => x.name !== 'react-vendor')) {
            expect(react, `react-vendor vs ${g.name}`).toBeGreaterThan(g.priority)
        }
    })

    it('ranks the lazy calendar-vendor below every eager group, sentry included', () => {
        const calendar = group('calendar-vendor').priority
        for (const g of groups.filter((x) => x.name !== 'calendar-vendor')) {
            expect(calendar, `calendar-vendor vs ${g.name}`).toBeLessThan(g.priority)
        }
    })

    it('gives every group a distinct priority so the claim order never falls back to ties', () => {
        expect(new Set(groups.map((g) => g.priority)).size).toBe(groups.length)
    })

    it.each([
        ['react/index.js', 'react-vendor'],
        ['react-dom/client.js', 'react-vendor'],
        ['react-big-calendar/lib/index.js', 'calendar-vendor'],
        ['@sentry/react/build/esm/index.js', 'sentry'],
    ])('the group test captures %s in %s only', (pkgPath, expected) => {
        const captured = groups.filter((g) => g.test(nm(pkgPath))).map((g) => g.name)
        expect(captured).toEqual([expected])
    })

    it('no group test captures app code or Session Replay', () => {
        for (const id of [app('./src/main.tsx'), nm('@sentry/replay/build/npm/esm/index.js')]) {
            expect(groups.filter((g) => g.test(id)).map((g) => g.name)).toEqual([])
        }
    })
})
