/**
 * ROK-1835 L4 — armory read routes against a real database: member list /
 * detail / map meta (shape-locked by the contract schemas), the SteamID64
 * absent from every member response and present only in the admin list,
 * 401 signed-out, 404 unknown, pagination bounds (T14).
 */
import { eq } from 'drizzle-orm';
import {
  ValheimCharacterDetailSchema,
  ValheimCharacterListResponseSchema,
  ValheimMapMetaSchema,
} from '@raid-ledger/contract';
import { getTestApp, type TestApp } from '../../../../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../../common/testing/narrow';
import * as schema from '../../../../drizzle/schema';
import { SettingsService } from '../../../../settings/settings.service';
import { PluginRegistryService } from '../../../plugin-host/plugin-registry.service';
import { PELICAN_PLUGIN_ID } from '../../../pelican/pelican.constants';
import { fakeServer } from '../../../pelican/testing/pelican-fixtures';
import { memberToken } from '../../../pelican/testing/pelican-integration.helpers';
import { VALHEIM_GAME_SLUG, VALHEIM_PLUGIN_ID } from '../../valheim.constants';
import { loadValheimFixture } from '../../link/ingest/valheim-link-ingest.testing';
import { valheimSnapshotRow } from '../../link/ingest/valheim-link-snapshot.helpers';
import { ValheimArmoryImportService } from '../valheim-armory-import.service';
import { ensureFixtureHubId } from '../valheim-armory-map-hub.helpers';

const STEAM = '76561198000000001'; // character + map fixtures
const SHA = 'a'.repeat(64); // map-shared-layer base map
const PLUGINS = [PELICAN_PLUGIN_ID, VALHEIM_PLUGIN_ID];
const BASE = '/plugins/valheim/armory/characters';
const ADMIN_LIST = '/admin/plugins/valheim/armory/characters';
let testApp: TestApp;
let gameId: number;

const registry = () => testApp.app.get(PluginRegistryService);
const drain = () => testApp.app.get(ValheimArmoryImportService).drainOnce();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const get = (url: string, token: string) =>
  testApp.request.get(url).set(auth(token));

async function makeServer(n: number): Promise<number> {
  const s = fakeServer(n);
  const [row] = nonEmpty(
    await testApp.db
      .insert(schema.pelicanServers)
      .values({
        panelUuid: s.uuid,
        identifier: s.identifier,
        name: s.name,
        gameId,
      })
      .returning({ id: schema.pelicanServers.id }),
    'server',
  );
  return row.id;
}

/** Store fixtures as pending snapshots on a server and drain them. */
async function importFixtures(serverId: number, ...names: string[]) {
  for (const name of names) {
    const row = valheimSnapshotRow(serverId, loadValheimFixture(name) as never);
    await testApp.db.insert(schema.valheimLinkSnapshots).values(row);
  }
  await drain();
}

async function profileOn(serverId: number): Promise<number> {
  const P = schema.valheimProfiles;
  const [p] = nonEmpty(
    await testApp.db
      .select({ id: P.id })
      .from(P)
      .where(eq(P.pelicanServerId, serverId)),
    'profile',
  );
  return p.id;
}

async function mapOn(serverId: number): Promise<number> {
  const M = schema.valheimMaps;
  const [m] = nonEmpty(
    await testApp.db
      .select({ id: M.id })
      .from(M)
      .where(eq(M.pelicanServerId, serverId)),
    'map',
  );
  return m.id;
}

/** Import the character + shared-layer map on a fresh server. */
async function seedCharacter(n: number) {
  const serverId = await makeServer(n);
  await importFixtures(serverId, 'character-vanilla', 'map-shared-layer');
  return {
    serverId,
    id: await profileOn(serverId),
    mapId: await mapOn(serverId),
  };
}

async function rename(id: number, name: string): Promise<void> {
  const P = schema.valheimProfiles;
  await testApp.db.update(P).set({ name }).where(eq(P.id, id));
}

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  for (const slug of PLUGINS) {
    await registry().ensureInstalled(slug);
    await registry().activate(slug);
  }
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.games)
      .values({ name: 'Valheim', slug: VALHEIM_GAME_SLUG })
      .returning({ id: schema.games.id }),
    'game',
  );
  gameId = g.id;
});

afterEach(async () => {
  for (const slug of PLUGINS) {
    if (registry().isActive(slug)) await registry().deactivate(slug);
  }
  testApp.app.get(SettingsService).invalidateCache(true);
});

describe('Valheim armory member reads (ROK-1835 L4)', () => {
  it('lists characters for a member without the SteamID64', async () => {
    const { id, serverId } = await seedCharacter(1);
    const res = await get(BASE, await memberToken(testApp, 'alice'));
    expect(res.status).toBe(200);
    const body = ValheimCharacterListResponseSchema.parse(res.body);
    expect(body.data).toEqual([
      expect.objectContaining({
        id,
        pelicanServerId: serverId,
        claimedBy: null,
      }),
    ]);
    expect(res.text).not.toContain(STEAM);
  });

  it('returns detail with the sheet and map refs, no SteamID64', async () => {
    const { id, mapId } = await seedCharacter(1);
    const res = await get(`${BASE}/${id}`, await memberToken(testApp, 'alice'));
    expect(res.status).toBe(200);
    const body = ValheimCharacterDetailSchema.parse(res.body);
    expect(body.maps).toEqual([expect.objectContaining({ id: mapId })]);
    expect(res.text).not.toContain(STEAM);
  });

  it('returns map meta with base-map readiness computed at read time', async () => {
    const { id, mapId, serverId } = await seedCharacter(1);
    const token = await memberToken(testApp, 'alice');
    const url = `${BASE}/${id}/maps/${mapId}`;
    const before = ValheimMapMetaSchema.parse((await get(url, token)).body);
    expect(before.baseMap).toMatchObject({ sha256: SHA, ready: false });
    expect(before.hasSharedExplored).toBe(true);
    await testApp.db.insert(schema.valheimLinkBlobs).values({
      pelicanServerId: serverId,
      sha256: SHA,
      byteLength: 3145728,
      contentType: 'image/png',
      width: 2048,
      height: 2048,
      storagePath: 'x/aa.png',
    });
    const after = await get(url, token);
    expect(ValheimMapMetaSchema.parse(after.body).baseMap?.ready).toBe(true);
    expect(after.text).not.toContain(STEAM);
  });

  it('404s an unknown character, an unknown map, and a map of another character', async () => {
    const a = await seedCharacter(1);
    const b = await seedCharacter(2);
    const token = await memberToken(testApp, 'alice');
    expect((await get(`${BASE}/999999`, token)).status).toBe(404);
    expect((await get(`${BASE}/${a.id}/maps/999999`, token)).status).toBe(404);
    expect((await get(`${BASE}/${a.id}/maps/${b.mapId}`, token)).status).toBe(
      404,
    );
  });

  it('401s every read route when signed out', async () => {
    const { id, mapId } = await seedCharacter(1);
    for (const url of [BASE, `${BASE}/${id}`, `${BASE}/${id}/maps/${mapId}`]) {
      expect((await testApp.request.get(url)).status).toBe(401);
    }
  });

  it('sorts by name and pages within bounds (pageSize ≤ 100)', async () => {
    const servers: number[] = [];
    for (const [n, name] of [
      [1, 'Cyra'],
      [2, 'Astrid'],
      [3, 'Bjorn'],
    ] as const) {
      const { id, serverId } = await seedCharacter(n);
      await rename(id, name);
      servers.push(serverId);
    }
    const token = await memberToken(testApp, 'alice');
    const page = (q: string) => get(`${BASE}?${q}`, token);
    const names = (r: { body: unknown }) =>
      ValheimCharacterListResponseSchema.parse(r.body).data.map((c) => c.name);
    expect(names(await page('page=1&pageSize=2'))).toEqual(['Astrid', 'Bjorn']);
    expect(names(await page('page=2&pageSize=2'))).toEqual(['Cyra']);
    expect(names(await page('page=3&pageSize=2'))).toEqual([]);
    expect((await page('pageSize=101')).status).toBe(400);
    expect((await page('page=0')).status).toBe(400);
    expect(names(await page(`serverId=${servers[0] ?? 0}`))).toEqual(['Cyra']);
  });
});

describe('Valheim armory admin owner list (ROK-1835 L4)', () => {
  it('includes steamId64 for admins and filters unclaimed', async () => {
    const a = await seedCharacter(1);
    const b = await seedCharacter(2);
    const P = schema.valheimProfiles;
    const adminId = testApp.seed.adminUser.id;
    await testApp.db
      .update(P)
      .set({ claimedBy: adminId, claimSource: 'admin', claimedAt: new Date() })
      .where(eq(P.id, b.id));
    const token = await loginAsAdmin(testApp.request, testApp.seed);
    const all = await get(ADMIN_LIST, token);
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(2);
    expect(all.body.data[0]).toMatchObject({ steamId64: STEAM });
    const open = await get(`${ADMIN_LIST}?unclaimed=true`, token);
    expect(open.body.data).toEqual([
      expect.objectContaining({ id: a.id, steamId64: STEAM }),
    ]);
  });

  it('refuses the admin list to a member (403)', async () => {
    await seedCharacter(1);
    const res = await get(ADMIN_LIST, await memberToken(testApp, 'alice'));
    expect(res.status).toBe(403);
    expect(res.text).not.toContain(STEAM);
  });
});

describe('Valheim armory — another member owns the character (ROK-1835 T14)', () => {
  it('a member reads a character owned by someone else: 200, owner shown, no SteamID64', async () => {
    const { id } = await seedCharacter(1);
    const reader = await memberToken(testApp, 'alice');
    await memberToken(testApp, 'bob');
    const U = schema.users;
    const [bob] = nonEmpty(
      await testApp.db
        .select({ id: U.id, username: U.username, discordId: U.discordId })
        .from(U)
        .where(eq(U.username, 'bob')),
      'bob',
    );
    const P = schema.valheimProfiles;
    await testApp.db
      .update(P)
      .set({ claimedBy: bob.id, claimSource: 'manual', claimedAt: new Date() })
      .where(eq(P.id, id));
    const detail = await get(`${BASE}/${id}`, reader);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      id,
      claimedBy: { id: bob.id, username: 'bob', discordId: bob.discordId },
    });
    expect(detail.text).not.toContain(STEAM);
    expect(detail.text).not.toContain('steamId64');
    const list = await get(BASE, reader);
    const [row] = nonEmpty(
      ValheimCharacterListResponseSchema.parse(list.body).data,
      'list row',
    );
    expect(row.claimedBy).toEqual(
      expect.objectContaining({ id: bob.id, username: 'bob' }),
    );
    expect(list.text).not.toContain(STEAM);
  });
});

/** ROK-2387 — a user with a real Discord snowflake claims profile `id`. */
async function claimByLinkedOwner(
  id: number,
  owner: string,
  snowflake: string,
) {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: snowflake, username: owner })
      .returning({ id: schema.users.id }),
    `owner ${owner}`,
  );
  const P = schema.valheimProfiles;
  await testApp.db
    .update(P)
    .set({ claimedBy: u.id, claimSource: 'manual', claimedAt: new Date() })
    .where(eq(P.id, id));
}

/** A member-role user who belongs to the hub of `serverId`; returns a token. */
async function hubMemberToken(username: string, serverId: number) {
  const token = await memberToken(testApp, username);
  const hubId = await ensureFixtureHubId(testApp.db, serverId, gameId);
  const [u] = nonEmpty(
    await testApp.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, username)),
    username,
  );
  await testApp.db.insert(schema.hubServerMembers).values({
    guildId: hubId,
    userId: u.id,
    source: 'manual',
    joinedAt: new Date(),
  });
  return token;
}

async function listOf(token: string) {
  const res = await get(BASE, token);
  expect(res.status).toBe(200);
  return ValheimCharacterListResponseSchema.parse(res.body);
}

describe('Valheim armory characters list — owner Discord names (ROK-2387)', () => {
  it('labels only rows on servers whose hub the viewer is a member of; staff see every row', async () => {
    const a = await seedCharacter(1);
    const b = await seedCharacter(2);
    await ensureFixtureHubId(testApp.db, b.serverId, gameId);
    await claimByLinkedOwner(a.id, 'owner_a', '623456789012345678');
    await claimByLinkedOwner(b.id, 'owner_b', '623456789012345679');
    const member = await hubMemberToken('alice', a.serverId);
    expect((await listOf(member)).ownerDiscordNames).toEqual({
      [String(a.id)]: 'owner_a',
    });
    const admin = await loginAsAdmin(testApp.request, testApp.seed);
    expect((await listOf(admin)).ownerDiscordNames).toEqual({
      [String(a.id)]: 'owner_a',
      [String(b.id)]: 'owner_b',
    });
  });

  it('a signed-in non-member sees the list but no labels', async () => {
    const a = await seedCharacter(1);
    await ensureFixtureHubId(testApp.db, a.serverId, gameId);
    await claimByLinkedOwner(a.id, 'owner_a', '623456789012345678');
    const res = await get(BASE, await memberToken(testApp, 'bob'));
    expect(res.status).toBe(200);
    expect(ValheimCharacterListResponseSchema.parse(res.body).data).toEqual([
      expect.objectContaining({ id: a.id }),
    ]);
    expect(res.body).not.toHaveProperty('ownerDiscordNames');
  });
});

/** ROK-2394 — the owner keys a claimer's identity rides on in a list row. */
const IDENTITY_KEYS = ['username', 'avatar', 'discordId'] as const;

describe('Valheim armory characters list — claimer only for hub members (ROK-2394)', () => {
  async function claimedOnHub() {
    const a = await seedCharacter(1);
    await ensureFixtureHubId(testApp.db, a.serverId, gameId);
    await claimByLinkedOwner(a.id, 'owner_a', '623456789012345678');
    return a;
  }

  it('a hub member sees who claimed the character', async () => {
    const a = await claimedOnHub();
    const [row] = (await listOf(await hubMemberToken('alice', a.serverId)))
      .data;
    expect(row).toMatchObject({ id: a.id, claimedBy: { username: 'owner_a' } });
    expect(row).not.toHaveProperty('claimed');
  });

  it('staff see who claimed the character', async () => {
    await claimedOnHub();
    const admin = await loginAsAdmin(testApp.request, testApp.seed);
    const [row] = (await listOf(admin)).data;
    expect(row?.claimedBy?.username).toBe('owner_a');
  });

  it('a signed-in non-member sees Claimed with no claimer identity', async () => {
    const a = await claimedOnHub();
    const res = await get(BASE, await memberToken(testApp, 'bob'));
    expect(res.status).toBe(200);
    const [row] = ValheimCharacterListResponseSchema.parse(res.body).data;
    expect(row).toMatchObject({ id: a.id, claimedBy: null, claimed: true });
    // Guard: nothing identifying the claimer anywhere in the raw payload.
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain('owner_a');
    expect(raw).not.toContain('623456789012345678');
    for (const key of IDENTITY_KEYS) expect(raw).not.toContain(`"${key}"`);
  });

  it('a non-member still sees their own claim', async () => {
    const a = await seedCharacter(1);
    await ensureFixtureHubId(testApp.db, a.serverId, gameId);
    const token = await memberToken(testApp, 'carol');
    const [u] = nonEmpty(
      await testApp.db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.username, 'carol')),
      'carol',
    );
    const P = schema.valheimProfiles;
    await testApp.db
      .update(P)
      .set({ claimedBy: u.id, claimSource: 'manual', claimedAt: new Date() })
      .where(eq(P.id, a.id));
    const [row] = (await listOf(token)).data;
    expect(row?.claimedBy?.username).toBe('carol');
  });

  it('an anonymous viewer gets 401 and no list at all', async () => {
    await claimedOnHub();
    const res = await testApp.request.get(BASE);
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('owner_a');
  });
});

/** ROK-2394 — the existing user `username` claims profile `id`. */
async function claimAs(username: string, id: number): Promise<void> {
  const [u] = nonEmpty(
    await testApp.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, username)),
    username,
  );
  const P = schema.valheimProfiles;
  await testApp.db
    .update(P)
    .set({ claimedBy: u.id, claimSource: 'manual', claimedAt: new Date() })
    .where(eq(P.id, id));
}

describe('Valheim armory character detail + claim history — claimer only for hub members (ROK-2394)', () => {
  async function claimedOnHub() {
    const a = await seedCharacter(1);
    await ensureFixtureHubId(testApp.db, a.serverId, gameId);
    await claimByLinkedOwner(a.id, 'owner_a', '623456789012345678');
    return a;
  }

  async function detailOf(id: number, token: string) {
    const res = await get(`${BASE}/${id}`, token);
    expect(res.status).toBe(200);
    return { res, sheet: ValheimCharacterDetailSchema.parse(res.body) };
  }

  it('a hub member sees who claimed the character', async () => {
    const a = await claimedOnHub();
    const token = await hubMemberToken('alice', a.serverId);
    const { sheet } = await detailOf(a.id, token);
    expect(sheet.claimedBy?.username).toBe('owner_a');
    expect(sheet).not.toHaveProperty('claimed');
  });

  it('staff see who claimed the character', async () => {
    const a = await claimedOnHub();
    const admin = await loginAsAdmin(testApp.request, testApp.seed);
    const { sheet } = await detailOf(a.id, admin);
    expect(sheet.claimedBy?.username).toBe('owner_a');
  });

  it('a signed-in non-member sees Claimed with no claimer identity in the raw payload', async () => {
    const a = await claimedOnHub();
    const { res, sheet } = await detailOf(
      a.id,
      await memberToken(testApp, 'bob'),
    );
    expect(sheet).toMatchObject({ id: a.id, claimedBy: null, claimed: true });
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain('owner_a');
    expect(raw).not.toContain('623456789012345678');
    for (const key of IDENTITY_KEYS) expect(raw).not.toContain(`"${key}"`);
  });

  it('a non-member still sees their own claim', async () => {
    const a = await seedCharacter(1);
    await ensureFixtureHubId(testApp.db, a.serverId, gameId);
    const token = await memberToken(testApp, 'carol');
    await claimAs('carol', a.id);
    const { sheet } = await detailOf(a.id, token);
    expect(sheet.claimedBy?.username).toBe('carol');
  });

  it('the claim history is staff-only: a member or non-member gets 403 and no claimer', async () => {
    const a = await claimedOnHub();
    const url = `${ADMIN_LIST}/${a.id}/claim-events`;
    for (const token of [
      await hubMemberToken('alice', a.serverId),
      await memberToken(testApp, 'bob'),
    ]) {
      const res = await get(url, token);
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('owner_a');
    }
  });
});
