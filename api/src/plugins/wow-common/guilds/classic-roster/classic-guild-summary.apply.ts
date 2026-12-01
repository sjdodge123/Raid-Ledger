/**
 * ROK-2266 D10 / ruling 5 — store a Classic guild's summary facts (founded,
 * faction, Blizzard guild id, `ok`/`not_found`/`disbanded`) through the shared
 * pure `summaryPatch`. A 403 (`unavailable`) or exhausted 429 writes NOTHING:
 * a refused guild must never walk the 404 → `disbanded` rule. Runs outside the
 * roster transaction and never throws.
 */
import * as Sentry from '@sentry/nestjs';
import { and, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../../../drizzle/schema';
import type { SummaryFetch } from '../../blizzard-forever-guild-summary.helpers';
import {
  summaryPatch,
  type SummaryPatch,
  type SummaryState,
} from '../blizzard-summary-apply';
import type {
  ClassicFetchOutcome,
  ClassicGuildSummary,
} from './classic-guild.fetch';

type Db = PostgresJsDatabase<typeof schema>;
type Logger = { warn: (msg: string) => void };

/** Which hub, under which realm + slug (a write lands only while both hold). */
export interface ClassicSummaryTarget {
  id: number;
  region: string;
  realmSlug: string;
  guildSlug: string;
}

/** The shared rule's input for an outcome, or null for "write nothing". */
export function toSummaryFetch(
  outcome: ClassicFetchOutcome<ClassicGuildSummary>,
): SummaryFetch | null {
  if (outcome.kind === 'found')
    return { kind: 'found', summary: outcome.value };
  if (outcome.kind === 'not_found') return { kind: 'not_found' };
  return null;
}

async function writePatch(
  db: Db,
  target: ClassicSummaryTarget,
  patch: SummaryPatch,
): Promise<void> {
  const g = schema.guilds;
  await db
    .update(g)
    .set({ ...patch, updatedAt: new Date() })
    .where(
      and(
        eq(g.id, target.id),
        eq(g.realmSlug, target.realmSlug),
        eq(g.guildSlug, target.guildSlug),
      ),
    );
}

async function readState(
  db: Db,
  guildId: number,
): Promise<SummaryState | null> {
  const g = schema.guilds;
  const [row] = await db
    .select({
      blizzardGuildId: g.blizzardGuildId,
      blizzardNotFoundSince: g.blizzardNotFoundSince,
      blizzardSummaryStatus: g.blizzardSummaryStatus,
    })
    .from(g)
    .where(eq(g.id, guildId))
    .limit(1);
  return row ?? null;
}

async function apply(
  db: Db,
  target: ClassicSummaryTarget,
  fetch: SummaryFetch,
): Promise<void> {
  const state = await readState(db, target.id);
  if (state === null) return;
  const { patch, mismatch } = summaryPatch(state, fetch, new Date());
  if (mismatch) {
    Sentry.captureMessage('Classic guild summary id mismatch', {
      level: 'warning',
      tags: { guildId: String(target.id), region: target.region },
      fingerprint: ['classic-guild-summary-id-mismatch', String(target.id)],
    });
  }
  await writePatch(db, target, patch);
}

/**
 * Fetch + apply one Classic guild's summary. Never throws: a failure records
 * summary status `error` and goes to Sentry (tags only, never token or body).
 */
export async function syncClassicGuildSummary(
  db: Db,
  fetchSummary: () => Promise<ClassicFetchOutcome<ClassicGuildSummary>>,
  target: ClassicSummaryTarget,
  logger: Logger,
): Promise<void> {
  try {
    const fetch = toSummaryFetch(await fetchSummary());
    if (fetch !== null) await apply(db, target, fetch);
  } catch (err: unknown) {
    Sentry.captureException(err, {
      tags: { guildId: String(target.id), region: target.region },
    });
    const msg = err instanceof Error ? err.message : 'Unknown error';
    logger.warn(`Classic guild summary sync failed for ${target.id}: ${msg}`);
    try {
      await writePatch(db, target, { blizzardSummaryStatus: 'error' });
    } catch (e: unknown) {
      const m = e instanceof Error ? e.message : 'Unknown error';
      logger.warn(
        `Could not record Classic summary error for ${target.id}: ${m}`,
      );
    }
  }
}
