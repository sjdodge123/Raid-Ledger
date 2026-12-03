/**
 * ROK-2394 — the characters list withholds the claimer from a viewer who is
 * not a member (or staff) of the row's server hub, keeping `claimed: true`.
 */
import type { ValheimCharacterSummary } from '@raid-ledger/contract';
import type { GuildActor } from '../../../../guilds/guild-access.service';
import {
  viewerScopedList,
  redactDetailClaimer,
  type ListOwnerNamesDeps,
} from './valheim-list-owner-names.helpers';

const OWNER = { id: 9, username: 'owner_a', avatar: 'abc', discordId: '600' };

function row(
  id: number,
  serverId: number,
  claimedBy: ValheimCharacterSummary['claimedBy'],
): ValheimCharacterSummary {
  return {
    id,
    pelicanServerId: serverId,
    serverName: 'Srv',
    name: `Char${id}`,
    worldName: 'W',
    claimedBy,
    claimSource: claimedBy ? 'manual' : null,
    capturedAt: '2026-12-01T00:00:00.000Z',
    gameVersion: '0.220',
  };
}

/** Server 1's hub (id 11) has the member; server 2's hub (id 22) does not. */
function deps(): ListOwnerNamesDeps {
  return {
    repo: {
      findServerHub: (sid: number) =>
        Promise.resolve({ id: sid === 1 ? 11 : 22, hidden: false }),
    },
    access: {
      isMember: (_u: number, hub: number) => Promise.resolve(hub === 11),
    },
    ownerNames: { byKey: () => Promise.resolve({}) },
  };
}

const MEMBER: GuildActor = { id: 2, role: 'member' };
const ADMIN: GuildActor = { id: 1, role: 'admin' };

describe('viewerScopedList — claimer redaction (ROK-2394)', () => {
  it('keeps the claimer on a member server and withholds it elsewhere', async () => {
    const out = await viewerScopedList(deps(), MEMBER, [
      row(1, 1, OWNER),
      row(2, 2, OWNER),
    ]);
    expect(out.data[0]?.claimedBy).toEqual(OWNER);
    expect(out.data[1]).toMatchObject({ claimedBy: null, claimed: true });
    expect(JSON.stringify(out.data[1])).not.toContain('owner_a');
  });

  it('keeps the viewer their own claim and staff every claimer', async () => {
    const own = { ...OWNER, id: MEMBER.id };
    const mine = await viewerScopedList(deps(), MEMBER, [row(2, 2, own)]);
    expect(mine.data[0]?.claimedBy).toEqual(own);
    const staff = await viewerScopedList(deps(), ADMIN, [row(2, 2, OWNER)]);
    expect(staff.data[0]?.claimedBy).toEqual(OWNER);
  });

  it('leaves an unclaimed row unclaimed', async () => {
    const out = await viewerScopedList(deps(), MEMBER, [row(3, 2, null)]);
    expect(out.data[0]).toMatchObject({ claimedBy: null });
    expect(out.data[0]).not.toHaveProperty('claimed');
  });
});

describe('redactDetailClaimer — the detail read (ROK-2394)', () => {
  const access = deps().access;
  const sheet = row(5, 2, OWNER);

  it('withholds the claimer from a non-member of the hub, keeping claimed', async () => {
    const out = await redactDetailClaimer(access, MEMBER, 22, sheet);
    expect(out).toMatchObject({ claimedBy: null, claimed: true });
    expect(JSON.stringify(out)).not.toContain('owner_a');
  });

  it('withholds the claimer when the server has no hub', async () => {
    const out = await redactDetailClaimer(access, MEMBER, null, sheet);
    expect(out).toMatchObject({ claimedBy: null, claimed: true });
  });

  it('keeps the claimer for a hub member, staff and the claimer', async () => {
    expect(
      (await redactDetailClaimer(access, MEMBER, 11, sheet)).claimedBy,
    ).toEqual(OWNER);
    expect(
      (await redactDetailClaimer(access, ADMIN, 22, sheet)).claimedBy,
    ).toEqual(OWNER);
    const own = row(5, 2, { ...OWNER, id: MEMBER.id });
    expect(
      (await redactDetailClaimer(access, MEMBER, 22, own)).claimedBy?.id,
    ).toBe(MEMBER.id);
  });

  it('leaves an unclaimed sheet without a claimed flag', async () => {
    const out = await redactDetailClaimer(access, MEMBER, 22, row(6, 2, null));
    expect(out).not.toHaveProperty('claimed');
  });
});
