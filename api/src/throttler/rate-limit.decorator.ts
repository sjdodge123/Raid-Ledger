import { Throttle } from '@nestjs/throttler';

/** When true, all rate limits are effectively disabled (set to 999999). */
const isTestEnv = process.env.THROTTLE_DISABLED === 'true';

/**
 * ROK-1633: a fleet/demo env puts every Playwright worker (three projects,
 * ~14 workers) behind ONE IP, so `search` and `refresh` ran dry in seconds and
 * the web rendered the 429s as "No games found" / "We couldn't find that game"
 * — different unrelated specs hard-failed on every gate. DEMO_MODE already
 * lifts the global throttler (throttler.module.ts); these per-route overrides
 * win over it, so the two browse-path tiers follow it here. `auth`, `admin`,
 * `export` and `public` deliberately do NOT: fleet envs are public and carry a
 * stable admin password. Production sets neither variable.
 */
const isBrowseRelaxed = isTestEnv || process.env.DEMO_MODE === 'true';

/**
 * Tiered rate-limit overrides.
 * The default global throttler allows 60 req/min.
 * These tiers tighten or loosen that limit per use case.
 */
export const RATE_LIMIT_TIERS = {
  auth: { ttl: 60_000, limit: isTestEnv ? 999_999 : 10 },
  search: { ttl: 60_000, limit: isBrowseRelaxed ? 999_999 : 30 },
  admin: { ttl: 60_000, limit: isTestEnv ? 999_999 : 120 },
  export: { ttl: 60_000, limit: isTestEnv ? 999_999 : 5 },
  // ROK-1067: per-IP throttle for public-share lineup endpoint.
  public: { ttl: 60_000, limit: isTestEnv ? 999_999 : 60 },
  // ROK-1353: POST /auth/refresh is browser-automatic (fires on page mounts
  // and 401 retries, including anonymous visitors' probes), so a whole guild
  // behind one NAT shares the bucket. The 'auth' tier's 10/min trips under
  // normal multi-tab use and forces spurious logouts. Token brute force is
  // not a concern (256-bit random, hash-matched), so match the global 60/min.
  refresh: { ttl: 60_000, limit: isBrowseRelaxed ? 999_999 : 60 },
  // ROK-1599: the public ICS subscribe feed. Calendar apps poll it about
  // hourly; 30/min per IP leaves room for a guild behind one NAT while
  // capping token guessing (a 256-bit token, hash-matched, so this is cheap
  // insurance, not the defence).
  calendarFeed: { ttl: 60_000, limit: isTestEnv ? 999_999 : 30 },
  // ROK-1942: hub Gallery image bytes. One grid page is 24 thumbnails, so
  // browsing three pages plus a lightbox session (each step fetches the full
  // rendition and prefetches its neighbours) is ~100 requests in a minute from
  // ONE viewer, and a guild behind one NAT shares the bucket — the global
  // 60/min 429'd ordinary browsing. 600/min covers ~5 such viewers at once;
  // the bytes are auth-gated, immutable and browser-cached for a week.
  media: { ttl: 60_000, limit: isBrowseRelaxed ? 999_999 : 600 },
  // ROK-2420 D1: the public Discord avatar proxy. A roster page fires dozens
  // of avatar <img> requests from one NAT; same budget and browse relaxation
  // as `media`. The HMAC signature, checked before any I/O, is the defence.
  avatar: { ttl: 60_000, limit: isBrowseRelaxed ? 999_999 : 600 },
  // ROK-1965 D8: the coarse per-IP guard on hub Gallery uploads; the real
  // allowance is the per-user 20/hour window (hub-media-upload.limits.ts).
  upload: { ttl: 60_000, limit: isTestEnv ? 999_999 : 30 },
  // ROK-2370: starting a Discord sign-in code — 5 per 10 minutes per IP.
  signinStart: { ttl: 600_000, limit: isTestEnv ? 999_999 : 5 },
  // ROK-2370: the sign-in code page polls every 3s (20/min); 40/min per IP
  // leaves room for two devices behind one NAT. The device secret is 256-bit
  // and hash-matched, so this is not the guessing defence.
  signinPoll: { ttl: 60_000, limit: isTestEnv ? 999_999 : 40 },
  // TDB L2886: POST /scheduling-polls DMs every game-interested user (or every
  // invited member) and posts a channel card per poll, so the global 60/min
  // let one client fan out 60 polls' worth of DMs a minute. 10/min is far
  // above any real organiser's pace. Lifted in fleet/demo envs like the
  // browse tiers: Playwright creates many polls from one IP, and the route is
  // auth-gated (NotDeactivatedGuard) anyway.
  pollCreate: { ttl: 60_000, limit: isBrowseRelaxed ? 999_999 : 10 },
  // ROK-2377: /health and /health/ready probe DB + Redis, so they stay
  // throttled, but with a generous bucket: monitors and status checks behind
  // one shared IP (Cloudflare edge, NAT) must not 429 at the global 60/min.
  // Lifted in fleet/demo envs, where env-spin and the gates poll them.
  health: { ttl: 60_000, limit: isBrowseRelaxed ? 999_999 : 300 },
} as const;

export type RateLimitTier = keyof typeof RATE_LIMIT_TIERS;

/**
 * Convenience decorator that maps a tier name to @Throttle() overrides.
 *
 * Usage: `@RateLimit('auth')` on a controller method or class.
 */
export function RateLimit(
  tier: RateLimitTier,
): MethodDecorator & ClassDecorator {
  const { ttl, limit } = RATE_LIMIT_TIERS[tier];
  return Throttle({ default: { ttl, limit } });
}
