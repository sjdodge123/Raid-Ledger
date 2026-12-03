/**
 * ROK-2387 — owner Discord names for the cross-server Valheim characters
 * list. The list itself is open to every signed-in member (R4), so a label
 * ships only for rows on a server whose hub the viewer is a member of
 * (staff: every row). A server with no hub has no members → no labels.
 * ROK-2394: the same check withholds the claimer (`claimedBy`) itself.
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

/**
 * ROK-2394 — a row on a server whose hub the viewer is not in keeps the
 * claimed fact but not who claimed it. The viewer's own claim stays.
 */
export function redactClaimer(
  row: ValheimCharacterSummary,
  allowed: ReadonlySet<number>,
  viewerId: number,
): ValheimCharacterSummary {
  const owner = row.claimedBy;
  if (owner === null || owner.id === viewerId) return row;
  if (allowed.has(row.pelicanServerId)) return row;
  return { ...row, claimedBy: null, claimed: true };
}

/**
 * ROK-2394 — the detail read's claimer: kept for staff, the claimer
 * themselves and members of the character's hub (`hubId`); everyone else
 * gets `claimedBy: null, claimed: true`. No hub ⇒ no members ⇒ withheld.
 */
export async function redactDetailClaimer<T extends ValheimCharacterSummary>(
  access: Pick<GuildAccessService, 'isMember'>,
  actor: GuildActor,
  hubId: number | null,
  sheet: T,
): Promise<T> {
  const owner = sheet.claimedBy;
  if (owner === null || owner.id === actor.id || isStaff(actor)) return sheet;
  if (hubId !== null && (await access.isMember(actor.id, hubId))) return sheet;
  return { ...sheet, claimedBy: null, claimed: true };
}

/** The viewer-scoped list: claimer identity and Discord labels (ROK-2387) only for members/staff. */
export interface ViewerScopedList extends OwnerDiscordNamesSection {
  data: ValheimCharacterSummary[];
}

/**
 * `{ data, ownerDiscordNames }` for one list page: rows on a non-member's
 * servers lose their claimer (ROK-2394); labels are keyed by the row's
 * character id (as a string) and ship only for member servers (ROK-2387).
 */
export async function viewerScopedList(
  deps: ListOwnerNamesDeps,
  actor: GuildActor,
  rows: readonly ValheimCharacterSummary[],
): Promise<ViewerScopedList> {
  const claimed = rows.filter((r) => r.claimedBy !== null);
  if (claimed.length === 0) return { data: [...rows] };
  const servers = new Set(claimed.map((r) => r.pelicanServerId));
  const allowed = await memberServerIds(deps, actor, servers);
  const pairs = new Map<string, number>();
  for (const r of claimed) {
    if (r.claimedBy && allowed.has(r.pelicanServerId)) {
      pairs.set(String(r.id), r.claimedBy.id);
    }
  }
  const data = rows.map((r) => redactClaimer(r, allowed, actor.id));
  return { data, ...(await deps.ownerNames.byKey(pairs)) };
}
