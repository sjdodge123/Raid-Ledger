/**
 * ROK-2387 — owner Discord names for the cross-server Valheim characters
 * list. The list itself is open to every signed-in member (R4), so a label
 * ships only for rows on a server whose hub the viewer is a member of
 * (staff: every row). A server with no hub has no members → no labels.
 */
import type { ValheimCharacterSummary } from '@raid-ledger/contract';
import type {
  OwnerDiscordNamesService,
  OwnerDiscordNamesSection,
} from '../../../../discord-bot/member-names/owner-discord-names.service';
import {
  isStaff,
  type GuildAccessService,
  type GuildActor,
} from '../../../../guilds/guild-access.service';
import type { ValheimArmoryReadRepository } from './valheim-armory-read.repository';

export interface ListOwnerNamesDeps {
  repo: Pick<ValheimArmoryReadRepository, 'findServerHub'>;
  access: Pick<GuildAccessService, 'isMember'>;
  ownerNames: Pick<OwnerDiscordNamesService, 'byKey'>;
}

/** The servers (of `serverIds`) whose hub has the viewer as a member. */
async function memberServerIds(
  deps: ListOwnerNamesDeps,
  actor: GuildActor,
  serverIds: ReadonlySet<number>,
): Promise<Set<number>> {
  if (isStaff(actor)) return new Set(serverIds);
  const out = new Set<number>();
  for (const serverId of serverIds) {
    const hub = await deps.repo.findServerHub(serverId);
    if (hub && (await deps.access.isMember(actor.id, hub.id))) {
      out.add(serverId);
    }
  }
  return out;
}

/** `{ ownerDiscordNames }` keyed by the row's character id (as a string). */
export async function listOwnerNames(
  deps: ListOwnerNamesDeps,
  actor: GuildActor,
  rows: readonly ValheimCharacterSummary[],
): Promise<OwnerDiscordNamesSection> {
  const claimed = rows.filter((r) => r.claimedBy !== null);
  if (claimed.length === 0) return {};
  const servers = new Set(claimed.map((r) => r.pelicanServerId));
  const allowed = await memberServerIds(deps, actor, servers);
  const pairs = new Map<string, number>();
  for (const r of claimed) {
    if (r.claimedBy && allowed.has(r.pelicanServerId)) {
      pairs.set(String(r.id), r.claimedBy.id);
    }
  }
  return deps.ownerNames.byKey(pairs);
}
