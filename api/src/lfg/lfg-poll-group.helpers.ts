/**
 * ROK-2372 — the LFG group a scheduling poll was converted from, and the
 * instance/roster/title patch its grouping adapter builds for it.
 *
 * Derived at read time (spec D1, no migration): the hands that converted into
 * the poll (`lfg_intents.converted_to_poll_id`) on the POLL's game (D8) carry
 * their `group_key`. Exactly one non-empty key → that group (D2); zero (a
 * plain poll or the "Any" group) or several → nothing. The key is only ever
 * read through the active adapter (D3). Like the carryover read
 * (`lfg-poll-carryover.helpers.ts`) this is an enrichment: no adapter, an
 * unknown or removed instance, or a failed read give null, never a failed
 * lock-in (D4).
 */
import { and, eq } from 'drizzle-orm';
import type { LfgPollGroupDto } from '@raid-ledger/contract';
import * as schema from '../drizzle/schema';
import type {
  LfgGroupDescriptor,
  LfgLockInPatch,
} from '../plugins/plugin-host/lfg-grouping.adapter';
import { resolveLfgGrouping } from './lfg-grouping.helpers';
import type { LfgPollCarryoverDeps } from './lfg-poll-carryover.helpers';
import type { LfgDb } from './lfg-query.helpers';

/** The poll's one keyed group and the adapter's lock-in patch for it. */
export interface LfgPollGroup {
  group: LfgGroupDescriptor;
  patch: LfgLockInPatch;
}

/** The poll's game id + slug, or null when the match is gone. */
async function readMatchGame(
  db: LfgDb,
  matchId: number,
): Promise<{ gameId: number; gameSlug: string } | null> {
  const [row] = await db
    .select({ gameId: schema.games.id, gameSlug: schema.games.slug })
    .from(schema.communityLineupMatches)
    .innerJoin(
      schema.games,
      eq(schema.games.id, schema.communityLineupMatches.gameId),
    )
    .where(eq(schema.communityLineupMatches.id, matchId))
    .limit(1);
  return row ?? null;
}

/** Converted hands of this poll on its own game (D8). */
async function selectPollHands(
  db: LfgDb,
  matchId: number,
  gameId: number,
): Promise<{ intentId: number; groupKey: string }[]> {
  return db
    .select({
      intentId: schema.lfgIntents.id,
      groupKey: schema.lfgIntents.groupKey,
    })
    .from(schema.lfgIntents)
    .where(
      and(
        eq(schema.lfgIntents.convertedToPollId, matchId),
        eq(schema.lfgIntents.gameId, gameId),
      ),
    );
}

/**
 * D2: the single non-empty key and its hands; `'none'` when no hand is keyed,
 * `'many'` when two groups converted into the same poll.
 *
 * @param hands - The poll's converted hands.
 */
export function pickSingleGroupKey(
  hands: readonly { intentId: number; groupKey: string }[],
): { key: string; intentIds: number[] } | 'none' | 'many' {
  const byKey = new Map<string, number[]>();
  for (const h of hands) {
    if (h.groupKey === '') continue;
    byKey.set(h.groupKey, [...(byKey.get(h.groupKey) ?? []), h.intentId]);
  }
  if (byKey.size === 0) return 'none';
  if (byKey.size > 1) return 'many';
  const [entry] = [...byKey];
  return entry ? { key: entry[0], intentIds: entry[1] } : 'none';
}

async function readPollGroup(
  deps: LfgPollCarryoverDeps & {
    lfgGrouping: NonNullable<LfgPollCarryoverDeps['lfgGrouping']>;
  },
  matchId: number,
): Promise<LfgPollGroup | null> {
  const game = await readMatchGame(deps.db, matchId);
  if (game === null) return null;
  const adapter = resolveLfgGrouping(deps.lfgGrouping, game.gameSlug);
  if (adapter === null) return null;
  const picked = pickSingleGroupKey(
    await selectPollHands(deps.db, matchId, game.gameId),
  );
  if (picked === 'many') {
    deps.logger.warn(
      `Poll ${matchId} was converted from more than one LFG group; locking in without an instance`,
    );
  }
  if (typeof picked === 'string') return null;
  const group = await adapter.describeGroup(game, picked.key);
  if (group === null) return null;
  const patch = await adapter.buildLockInPatch(deps.db, {
    gameId: game.gameId,
    groupKey: picked.key,
    memberIntentIds: picked.intentIds,
  });
  return patch.contentInstances?.length ? { group, patch } : null;
}

/**
 * The poll's LFG group and its lock-in patch, or null when none applies or
 * the read fails (logged).
 *
 * @param deps - Db, the plugin registry (absent → null) and a logger.
 * @param matchId - The poll (`community_lineup_matches.id`).
 */
export async function loadLfgPollLockInPatch(
  deps: LfgPollCarryoverDeps,
  matchId: number,
): Promise<LfgPollGroup | null> {
  const { lfgGrouping } = deps;
  if (lfgGrouping === undefined) return null;
  try {
    return await readPollGroup({ ...deps, lfgGrouping }, matchId);
  } catch (err: unknown) {
    deps.logger.warn(
      `LFG poll group read failed for match ${matchId}; continuing without it: ${String(err)}`,
    );
    return null;
  }
}

/** The patch's catalogue instance ids (positive ints only). */
function instanceIds(patch: LfgLockInPatch): number[] {
  return (patch.contentInstances ?? [])
    .map((i) => i['id'])
    .filter(
      (id): id is number =>
        typeof id === 'number' && Number.isInteger(id) && id > 0,
    );
}

/**
 * Map a poll group to the match-detail wire shape (`MatchDetailResponseDto
 * .lfgGroup`). `rosterShape` is omitted, never `undefined`.
 *
 * @param pollGroup - From {@link loadLfgPollLockInPatch}.
 */
export function toLfgPollGroupDto(pollGroup: LfgPollGroup): LfgPollGroupDto {
  const { group, patch } = pollGroup;
  return {
    key: group.key,
    label: group.label,
    kind: group.kind,
    ...(group.rosterShape ? { rosterShape: { ...group.rosterShape } } : {}),
    contentInstanceIds: instanceIds(patch),
  };
}
