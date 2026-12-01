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

/** Whether the viewer is a member of `serverId`'s hub (no hub ⇒ false). */
async function isServerMember(
  deps: ListOwnerNamesDeps,
  actor: GuildActor,
  serverId: number,
): Promise<boolean> {
  const hub = await deps.repo.findServerHub(serverId);
  return hub ? deps.access.isMember(actor.id, hub.id) : false;
}

/**
 * The servers (of `serverIds`) whose hub has the viewer as a member. The set
 * is bounded by one list page's distinct servers, so the checks run in
 * parallel rather than one after another.
 */
async function memberServerIds(
  deps: ListOwnerNamesDeps,
  actor: GuildActor,
  serverIds: ReadonlySet<number>,
): Promise<Set<number>> {
  if (isStaff(actor)) return new Set(serverIds);
  const ids = [...serverIds];
  const member = await Promise.all(
    ids.map((id) => isServerMember(deps, actor, id)),
  );
  return new Set(ids.filter((_, i) => member[i] === true));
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
