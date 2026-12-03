/**
 * ROK-1785 — `/plugins/wow/guilds` against a real database: the 403 matrix on
 * `GET /:id` and the editors endpoints (GM, delegated rank, delegated member,
 * plain member, soft-removed member, non-member, admin), the roster shape,
 * `by-character`, `?gameId` and `/mine`.
 */
import * as bcrypt from 'bcrypt';
import { eq, inArray } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { loginAsAdmin } from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';

const SNAP = new Date('2026-10-10T20:00:00.000Z');
const OLD = new Date('2026-09-01T20:00:00.000Z');
const BASE = '/plugins/wow/guilds';

type Who = 'gm' | 'officer' | 'deleg' | 'plain' | 'removed' | 'outsider';

let testApp: TestApp;
let guildId: number;
let otherGuildId: number;
const tokens = {} as Record<Who | 'admin', string>;
const charIds = {} as Record<Who, string>;
const memberIds = {} as Record<Who, number>;

async function insertGuild(name: string): Promise<number> {
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: testApp.seed.game.id,
        region: 'us',
        name,
        nameKey: name.toLowerCase(),
        source: 'addon_import',
        lastSnapshotAt: SNAP,
      })
      .returning(),
    'guild',
  );
  return g.id;
}

/** A server + a community hub on the game; `plain` joins the community. */
async function insertOtherKindHubs(): Promise<number[]> {
  const base = { gameId: testApp.seed.game.id, region: 'us' } as const;
  const hubs = await testApp.db
    .insert(schema.guilds)
    .values([
      {
        ...base,
        kind: 'game_server',
        source: 'pelican',
        name: 'A Server',
        nameKey: 'a server',
      },
      {
        ...base,
        kind: 'game_community',
        source: 'community',
        name: 'A Crew',
        nameKey: 'a crew',
      },
    ])
    .returning({ id: schema.guilds.id });
  const [plain] = nonEmpty(
    await testApp.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, 'plain')),
    'plain user',
  );
  const crew = nonEmpty(hubs.slice(1), 'community hub')[0];
  await testApp.db
    .insert(schema.hubCommunityMembers)
    .values({ guildId: crew.id, userId: plain.id, role: 'member' });
  return hubs.map((h) => h.id);
}

/** A user with a local login + a character + (optionally) a member row. */
async function seedUser(who: Who, rankIndex: number | null, seenAt = SNAP) {
  const email = `${who}@guild.test`;
  const [user] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `local:${email}`, username: who, role: 'member' })
      .returning(),
    'user',
  );
  await testApp.db.insert(schema.localCredentials).values({
    email,
    passwordHash: await bcrypt.hash('TestPassword123!', 4),
    userId: user.id,
  });
  const guid = `Player-1-${who}`;
  const [char] = nonEmpty(
    await testApp.db
      .insert(schema.characters)
      .values({
        userId: user.id,
        gameId: testApp.seed.game.id,
        name: who,
        addonGuid: guid,
        role: 'dps',
        roleOverride: who === 'gm' ? 'tank' : null,
        isMain: true,
      })
      .returning(),
    'character',
  );
  charIds[who] = char.id;
  if (rankIndex !== null) {
    memberIds[who] = await insertMember(guid, who, rankIndex, seenAt);
  }
  const res = await testApp.request
    .post('/auth/local')
    .send({ email, password: 'TestPassword123!' });
  tokens[who] = res.body.access_token as string;
}

async function insertMember(
  guid: string | null,
  name: string,
  rankIndex: number,
  seenAt: Date,
  gid = guildId,
): Promise<number> {
  const [row] = nonEmpty(
    await testApp.db
      .insert(schema.guildMembers)
      .values({
        guildId: gid,
        guid,
        characterName: name,
        rankIndex,
        rankName: `Rank ${rankIndex}`,
        source: 'addon_import',
        lastSeenAt: seenAt,
      })
      .returning(),
    'member',
  );
  return row.id;
}

const get = (path: string, who?: Who | 'admin') => {
  const req = testApp.request.get(`${BASE}${path}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};

beforeAll(async () => {
  testApp = await getTestApp();
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('blizzard');
  await registry.activate('blizzard');
  guildId = await insertGuild('Ledger Keepers');
  otherGuildId = await insertGuild('Other Guild');
  await seedUser('gm', 0);
  await seedUser('officer', 1);
  await seedUser('deleg', 3);
  await seedUser('plain', 3);
  await seedUser('removed', 3, OLD);
  await seedUser('outsider', null);
  await insertMember('Player-1-unlinked', 'Unlinked', 3, SNAP);
  await testApp.db.insert(schema.guildEditors).values([
    { guildId, kind: 'rank', rankIndex: 1 },
    // ROK-1794: rank grants are inert; the officer edits via a member grant.
    { guildId, kind: 'member', guildMemberId: memberIds.officer },
    { guildId, kind: 'member', guildMemberId: memberIds.deleg },
  ]);
  tokens.admin = await loginAsAdmin(testApp.request, testApp.seed);
});

describe('GET /:id — view matrix', () => {
  it.each([
    [
      'gm',
      {
        role: 'member',
        canEdit: false,
        canManageEditors: false,
        notificationsMuted: false,
        // ROK-1815: rank 0 is labelled, never granted (GM_RANK_IMPLIES_EDIT off).
        isGuildMaster: true,
        isStaff: false,
        // ROK-1814 ruling 2026-10-30: the GM may change the crest (only).
        canEditCrest: true,
      },
    ],
    [
      'officer',
      {
        role: 'officer',
        canEdit: true,
        canManageEditors: false,
        notificationsMuted: false,
        isStaff: false,
        canEditCrest: true,
      },
    ],
    [
      'deleg',
      {
        role: 'officer',
        canEdit: true,
        canManageEditors: false,
        notificationsMuted: false,
        isStaff: false,
        canEditCrest: true,
      },
    ],
    [
      'plain',
      {
        role: 'member',
        canEdit: false,
        canManageEditors: false,
        notificationsMuted: false,
        isStaff: false,
        canEditCrest: false,
      },
    ],
    // A staff non-member cannot mute, so its viewer omits notificationsMuted.
    [
      'admin',
      {
        role: 'leader',
        canEdit: true,
        canManageEditors: true,
        isStaff: true,
        canEditCrest: true,
      },
    ],
  ] as const)('%s → 200 with viewer %o', async (who, viewer) => {
    const res = await get(`/${guildId}`, who);
    expect(res.status).toBe(200);
    expect(res.body.viewer).toEqual(viewer);
    expect(res.body.guild.name).toBe('Ledger Keepers');
  });

  it.each(['removed', 'outsider'] as const)('%s → 403', async (who) => {
    expect((await get(`/${guildId}`, who)).status).toBe(403);
  });

  it('401 without a token; admin gets 404 for a missing guild', async () => {
    expect((await get(`/${guildId}`)).status).toBe(401);
    expect((await get('/999999', 'admin')).status).toBe(404);
  });

  it('groups the live roster by rank, links characters, drops soft-removed', async () => {
    const res = await get(`/${guildId}`, 'plain');
    const ranks = res.body.ranks as {
      rankIndex: number;
      members: { name: string; characterId: string | null }[];
    }[];
    expect(ranks.map((r) => r.rankIndex)).toEqual([0, 1, 3]);
    const rank3 = ranks.find((r) => r.rankIndex === 3);
    expect(rank3?.members.map((m) => m.name)).toEqual([
      'deleg',
      'plain',
      'Unlinked',
    ]);
    expect(rank3?.members[2]?.characterId).toBeNull();
    expect(ranks[0]?.members[0]).toMatchObject({
      characterId: charIds.gm,
      effectiveRole: 'tank',
      isMain: true,
    });
    // One per linked user: gm tank; officer/deleg/plain dps; plus the
    // role-less unlinked member as unknown (ROK-2158).
    expect(res.body.roleCounts).toEqual({
      tank: 1,
      healer: 0,
      dps: 3,
      unknown: 1,
    });
  });
});

describe('GET /:id — 403 body (ROK-2132)', () => {
  it('the 403 names HUB_NOT_MEMBER + kind on both page routes (ROK-2132)', async () => {
    const body = {
      statusCode: 403,
      error: 'Forbidden',
      message: 'Not a member of this guild',
      code: 'HUB_NOT_MEMBER',
      kind: 'wow_guild',
    };
    const alias = await get(`/${guildId}`, 'outsider');
    expect(alias.body).toEqual(body);
    const core = await testApp.request
      .get(`/guilds/${guildId}`)
      .set('Authorization', `Bearer ${tokens.outsider}`);
    expect(core.status).toBe(403);
    expect(core.body).toEqual(body);
  });
});

describe('editors endpoints — manage matrix', () => {
  it.each(['admin'] as const)('%s lists editors', async (who) => {
    const res = await get(`/${guildId}/editors`, who);
    expect(res.status).toBe(200);
    expect(res.body.editors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'rank',
          rankIndex: 1,
          rankName: 'Rank 1',
        }),
        expect.objectContaining({ kind: 'member', memberName: 'deleg' }),
      ]),
    );
  });

  it.each(['gm', 'officer', 'deleg', 'plain', 'removed', 'outsider'] as const)(
    '%s → 403 on list, create and delete',
    async (who) => {
      const auth = `Bearer ${tokens[who]}`;
      expect((await get(`/${guildId}/editors`, who)).status).toBe(403);
      const post = await testApp.request
        .post(`${BASE}/${guildId}/editors`)
        .set('Authorization', auth)
        .send({ kind: 'rank', rankIndex: 2 });
      expect(post.status).toBe(403);
      const del = await testApp.request
        .delete(`${BASE}/${guildId}/editors/1`)
        .set('Authorization', auth);
      expect(del.status).toBe(403);
    },
  );

  it('admin grants a rank, a duplicate is 409, delete is 204 then 404', async () => {
    const auth = `Bearer ${tokens.admin}`;
    const post = () =>
      testApp.request
        .post(`${BASE}/${guildId}/editors`)
        .set('Authorization', auth)
        .send({ kind: 'rank', rankIndex: 3 });
    const created = await post();
    expect(created.status).toBe(201);
    const id = created.body.id as number;
    expect(created.body).toMatchObject({
      kind: 'rank',
      rankName: 'Rank 3',
      grantedBy: testApp.seed.adminUser.username,
    });
    expect((await post()).status).toBe(409);
    const del = () =>
      testApp.request
        .delete(`${BASE}/${guildId}/editors/${id}`)
        .set('Authorization', auth);
    expect((await del()).status).toBe(204);
    expect((await del()).status).toBe(404);
  });

  it('the GM edits only after admin grants them as a member (GM_RANK_IMPLIES_EDIT off)', async () => {
    const created = await testApp.request
      .post(`${BASE}/${guildId}/editors`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ kind: 'member', guildMemberId: memberIds.gm });
    expect(created.status).toBe(201);
    const res = await get(`/${guildId}`, 'gm');
    expect(res.body.viewer).toEqual({
      role: 'officer',
      canEdit: true,
      canManageEditors: false,
      notificationsMuted: false,
      isGuildMaster: true,
      isStaff: false,
      canEditCrest: true,
    });
    await testApp.db
      .delete(schema.guildEditors)
      .where(eq(schema.guildEditors.id, created.body.id as number));
  });

  it('400 on rank 0 and on a member of another guild', async () => {
    const outsiderRow = await insertMember(
      null,
      'Elsewhere',
      2,
      SNAP,
      otherGuildId,
    );
    const send = (body: object) =>
      testApp.request
        .post(`${BASE}/${guildId}/editors`)
        .set('Authorization', `Bearer ${tokens.admin}`)
        .send(body);
    expect((await send({ kind: 'rank', rankIndex: 0 })).status).toBe(400);
    expect(
      (await send({ kind: 'member', guildMemberId: outsiderRow })).status,
    ).toBe(400);
    await testApp.db
      .delete(schema.guildMembers)
      .where(eq(schema.guildMembers.id, outsiderRow));
  });
});

describe('deactivated users', () => {
  it('lose their roster link; their role stops counting (membership: guild-access.integration)', async () => {
    const setDeactivated = (at: Date | null) =>
      testApp.db
        .update(schema.users)
        .set({ deactivatedAt: at })
        .where(eq(schema.users.username, 'deleg'));
    await setDeactivated(new Date());
    try {
      const res = await get(`/${guildId}`, 'plain');
      const rank3 = (
        res.body.ranks as {
          rankIndex: number;
          members: { name: string; characterId: string | null }[];
        }[]
      ).find((r) => r.rankIndex === 3);
      const deleg = rank3?.members.find((m) => m.name === 'deleg');
      expect(deleg?.characterId).toBeNull();
      expect(res.body.roleCounts).toMatchObject({ dps: 2 });
    } finally {
      await setDeactivated(null);
    }
  });
});

interface RosterMember {
  name: string;
  isViewer?: boolean;
  presence?: { online: boolean | null; lastOnlineDays: number | null };
  avatarUrl?: string | null;
}

/** Every member row of the page, keyed by name. */
async function rosterAs(
  who: Who | 'admin',
): Promise<Map<string, RosterMember>> {
  const res = await get(`/${guildId}`, who);
  expect(res.status).toBe(200);
  const ranks = res.body.ranks as { members: RosterMember[] }[];
  return new Map(ranks.flatMap((r) => r.members).map((m) => [m.name, m]));
}

describe('ROK-1173 — roster row extras', () => {
  it('flags isViewer on the viewer own row only; staff non-members see none', async () => {
    const asPlain = await rosterAs('plain');
    expect(asPlain.get('plain')?.isViewer).toBe(true);
    const othersAsPlain = [...asPlain.values()].filter(
      (m) => m.name !== 'plain' && 'isViewer' in m,
    );
    expect(othersAsPlain.map((m) => m.name)).toEqual([]);
    const asGm = await rosterAs('gm');
    expect(asGm.get('gm')?.isViewer).toBe(true);
    expect(asGm.get('plain')).not.toHaveProperty('isViewer');
    const asAdmin = await rosterAs('admin');
    const flagged = [...asAdmin.values()].filter((m) => 'isViewer' in m);
    expect(flagged.map((m) => m.name)).toEqual([]);
  });

  it('carries export presence and the linked avatar; omits both when absent', async () => {
    const avatar = 'https://render.example/plain.jpg';
    await testApp.db
      .update(schema.guildMembers)
      .set({ onlineAtExport: false, lastOnlineDays: 2 })
      .where(eq(schema.guildMembers.id, memberIds.plain));
    await testApp.db
      .update(schema.characters)
      .set({ avatarUrl: avatar })
      .where(eq(schema.characters.id, charIds.plain));
    try {
      const roster = await rosterAs('officer');
      expect(roster.get('plain')).toMatchObject({
        presence: { online: false, lastOnlineDays: 2 },
        avatarUrl: avatar,
      });
      expect(roster.get('gm')).not.toHaveProperty('presence');
      expect(roster.get('gm')).not.toHaveProperty('avatarUrl');
      expect(roster.get('Unlinked')).not.toHaveProperty('avatarUrl');
    } finally {
      await testApp.db
        .update(schema.guildMembers)
        .set({ onlineAtExport: null, lastOnlineDays: null })
        .where(eq(schema.guildMembers.id, memberIds.plain));
      await testApp.db
        .update(schema.characters)
        .set({ avatarUrl: null })
        .where(eq(schema.characters.id, charIds.plain));
    }
  });
});

describe('editors endpoints — cross-guild delete', () => {
  it("a manager of another guild cannot delete this guild's editor; the row survives", async () => {
    const [grant] = nonEmpty(
      await testApp.db
        .insert(schema.guildEditors)
        .values({ guildId, kind: 'rank', rankIndex: 2 })
        .returning(),
      'grant',
    );
    try {
      for (const who of ['gm', 'officer', 'deleg'] as const) {
        const res = await testApp.request
          .delete(`${BASE}/${otherGuildId}/editors/${grant.id}`)
          .set('Authorization', `Bearer ${tokens[who]}`);
        expect([403, 404]).toContain(res.status);
      }
      const admin = await testApp.request
        .delete(`${BASE}/${otherGuildId}/editors/${grant.id}`)
        .set('Authorization', `Bearer ${tokens.admin}`);
      expect(admin.status).toBe(404);
      const rows = await testApp.db
        .select()
        .from(schema.guildEditors)
        .where(eq(schema.guildEditors.id, grant.id));
      expect(rows).toHaveLength(1);
    } finally {
      await testApp.db
        .delete(schema.guildEditors)
        .where(eq(schema.guildEditors.id, grant.id));
    }
  });
});

describe('GET /by-character/:characterId', () => {
  it('401 without a token', async () => {
    expect((await get(`/by-character/${charIds.gm}`)).status).toBe(401);
  });

  it.each([
    ['plain', true],
    ['admin', true],
    ['outsider', false],
  ] as const)(
    '%s sees the guild + rank name; viewerCanOpen=%s',
    async (who, viewerCanOpen) => {
      const res = await get(`/by-character/${charIds.gm}`, who);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        rankName: 'Rank 0',
        guild: { id: guildId },
        viewerCanOpen,
      });
    },
  );

  it.each(['removed', 'outsider'] as const)(
    "%s's character → { data: null }",
    async (who) => {
      const res = await get(`/by-character/${charIds[who]}`, 'plain');
      expect(res.body).toEqual({ data: null });
    },
  );
});

describe('GET /?gameId= and /mine', () => {
  it('members see their guild; non-members none; admin every guild', async () => {
    const q = `?gameId=${testApp.seed.game.id}`;
    const names = async (who: Who | 'admin') =>
      ((await get(q, who)).body.guilds as { name: string }[]).map(
        (g) => g.name,
      );
    expect(await names('plain')).toEqual(['Ledger Keepers']);
    expect(await names('outsider')).toEqual([]);
    expect(await names('removed')).toEqual([]);
    expect(await names('admin')).toEqual(['Ledger Keepers', 'Other Guild']);
    expect((await get('?gameId=abc', 'plain')).status).toBe(400);
  });

  it('lists WoW guilds only — never a server or community hub (ROK-1883)', async () => {
    const extra = await insertOtherKindHubs();
    try {
      const q = `?gameId=${testApp.seed.game.id}`;
      const kinds = async (who: Who | 'admin') =>
        ((await get(q, who)).body.guilds as { kind: string }[]).map(
          (g) => g.kind,
        );
      expect(await kinds('admin')).toEqual(['wow_guild', 'wow_guild']);
      expect(await kinds('plain')).toEqual(['wow_guild']);
    } finally {
      await testApp.db
        .delete(schema.guilds)
        .where(inArray(schema.guilds.id, extra));
    }
  });

  it('/mine carries the viewer rank and edit right', async () => {
    const gm = await get('/mine', 'gm');
    expect(gm.body.guilds).toEqual([
      expect.objectContaining({
        id: guildId,
        rankIndex: 0,
        rankName: 'Rank 0',
        canEdit: false,
      }),
    ]);
    const plain = await get('/mine', 'plain');
    expect(plain.body.guilds[0]).toMatchObject({
      rankIndex: 3,
      canEdit: false,
    });
    expect((await get('/mine', 'outsider')).body.guilds).toEqual([]);
  });
});

/**
 * ROK-2387 — each roster row carries `ownerDiscordName` (the linked owner's
 * Discord name) for members/staff; the page 403s anyone else. Offline test
 * bot → the stored @username; a `local:` id is not a linked Discord account.
 */
describe('GET /:id — ROK-2387 owner Discord name per roster row', () => {
  const setGmDiscordId = (discordId: string) =>
    testApp.db
      .update(schema.users)
      .set({ discordId })
      .where(eq(schema.users.username, 'gm'));

  beforeAll(() => setGmDiscordId('412387000000000031'));
  afterAll(() => setGmDiscordId('local:gm@guild.test'));

  const ownerNames = async (who: Who | 'admin') => {
    const res = await get(`/${guildId}`, who);
    expect(res.status).toBe(200);
    const ranks = res.body.ranks as {
      members: { name: string; ownerDiscordName?: string }[];
    }[];
    return new Map(
      ranks.flatMap((r) => r.members).map((m) => [m.name, m.ownerDiscordName]),
    );
  };

  it('a member and staff see the linked owner label; local-only and unlinked rows get none', async () => {
    for (const who of ['plain', 'admin'] as const) {
      const names = await ownerNames(who);
      expect(names.get('gm')).toBe('gm');
      expect(names.get('plain')).toBeUndefined();
      expect(names.get('Unlinked')).toBeUndefined();
    }
  });

  it('a non-member gets the 403 body with no label', async () => {
    const res = await get(`/${guildId}`, 'outsider');
    expect(res.status).toBe(403);
    expect(res.text).not.toContain('ownerDiscordName');
  });
});
