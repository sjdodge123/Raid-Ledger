import { createHash } from 'node:crypto';
import type {
  ValheimContainer,
  ValheimContainersMessage,
} from '@raid-ledger/contract';

/** Bump when the normalisation below changes: every stored hash then misses once. */
const HASH_VERSION = 'v1';

type Stack = ValheimContainer['items'][number];

/** The container's identity (unique per scan — the contract rejects duplicates). */
function identityOf(c: ValheimContainer): string {
  return `${c.prefab}|${c.x}|${c.y}|${c.z}|${c.creatorPlayerId}`;
}

/** `(prefab, quality)` is unique per container (contract), so this order is total. */
function compareStacks(a: Stack, b: Stack): number {
  if (a.prefab !== b.prefab) return a.prefab < b.prefab ? -1 : 1;
  return a.quality - b.quality;
}

/** Every container column the importer writes (minus scan/server ids) + its stacks. */
function containerLine(c: ValheimContainer): string {
  const stacks = [...c.items]
    .sort(compareStacks)
    .map((s) => [s.prefab, s.quality, s.stack]);
  return JSON.stringify([
    identityOf(c),
    c.privacy,
    c.vehicle,
    c.slots,
    c.usedSlots,
    c.unreadable,
    c.omittedEntries,
    stacks,
  ]);
}

/**
 * ROK-2335: sha256 (hex) over the normalised container/stack content the
 * importer writes for a scan — the world, then each container (sorted by
 * identity) with its stacks (sorted by prefab, quality). The per-scan header
 * (`capturedAt`, `gameVersion`, omitted counts, the snapshot id) is left out:
 * it changes every scan and is stored on the scan row regardless. Sorting
 * makes the hash blind to the order the mod walks its ZDOs in.
 */
export function containersPayloadHash(msg: ValheimContainersMessage): string {
  const hash = createHash('sha256').update(`${HASH_VERSION}|${msg.worldUid}\n`);
  const sorted = [...msg.containers].sort((a, b) => {
    const ka = identityOf(a);
    const kb = identityOf(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  for (const c of sorted) hash.update(`${containerLine(c)}\n`);
  return hash.digest('hex');
}
