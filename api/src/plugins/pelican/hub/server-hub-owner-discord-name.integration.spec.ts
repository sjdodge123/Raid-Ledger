/**
 * ROK-2387 — a server hub page labels each member's character with their
 * linked Discord name (`ownerDiscordName`) for members/staff only. The test
 * app's bot is offline, so the label is the stored @username fallback.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { PELICAN_PLUGIN_ID } from '../pelican.constants';
import { fakeServer } from '../testing/pelican-fixtures';
import { memberToken } from '../testing/pelican-integration.helpers';

let testApp: TestApp;
let adminToken: string;

const registry = () => testApp.app.get(PluginRegistryService);
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function enabledHub(): Promise<number> {
  const s = fakeServer(1);
  const [server] = nonEmpty(
    await testApp.db
      .insert(schema.pelicanServers)
      .values({
        panelUuid: s.uuid,
        identifier: s.identifier,
        name: 'Vale',
        gameId: testApp.seed.game.id,
        currentState: 'running',
        statusCheckedAt: new Date(),
        lastSyncedAt: new Date(),
      })
      .returning({ id: schema.pelicanServers.id }),
    'server',
  );
  await testApp.request
    .patch(`/admin/plugins/pelican/servers/${server.id}`)
    .set(auth(adminToken))
    .send({ communityHub: true })
    .expect(200);
  const [hub] = nonEmpty(
    await testApp.db
      .select({ id: schema.guilds.id })
      .from(schema.guilds)
      .where(eq(schema.guilds.pelicanServerId, server.id)),
    'hub',
  );
  return hub.id;
}

/** A member whose Discord account is linked (a real snowflake). */
async function linkedMember(username: string, discordId: string) {
  const token = await memberToken(testApp, username);
  await testApp.db
    .update(schema.users)
    .set({ discordId })
    .where(eq(schema.users.username, username));
  return token;
}

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  await registry().ensureInstalled(PELICAN_PLUGIN_ID);
  await registry().activate(PELICAN_PLUGIN_ID);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

afterEach(async () => {
  if (registry().isActive(PELICAN_PLUGIN_ID))
    await registry().deactivate(PELICAN_PLUGIN_ID);
  testApp.seed = await truncateAllTables(testApp.db);
});

describe('ROK-2387 server hub — owner Discord name', () => {
  it('a joined member sees the linked Discord name on member rows and arrivals', async () => {
    const guildId = await enabledHub();
    const token = await linkedMember('roknua', '123456789012345678');
    await testApp.request
      .post(`/plugins/pelican/hubs/${guildId}/join`)
      .set(auth(token))
      .expect(201);
    // Recent arrivals list only members the server has seen (first-seen).
    await testApp.db
      .update(schema.hubServerMembers)
      .set({ firstSeenAt: new Date() });
    const res = await testApp.request
      .get(`/guilds/${guildId}`)
      .set(auth(token))
      .expect(200);
    expect(res.body.ranks[0].members[0].server.ownerDiscordName).toBe('roknua');
    expect(res.body.server.recentArrivals?.[0]?.ownerDiscordName).toBe(
      'roknua',
    );
  });

  it('a member with no linked Discord account gets no label (no empty parentheses)', async () => {
    const guildId = await enabledHub();
    const token = await memberToken(testApp, 'local-only');
    await testApp.request
      .post(`/plugins/pelican/hubs/${guildId}/join`)
      .set(auth(token))
      .expect(201);
    const res = await testApp.request
      .get(`/guilds/${guildId}`)
      .set(auth(token))
      .expect(200);
    expect(res.body.ranks[0].members[0].server).not.toHaveProperty(
      'ownerDiscordName',
    );
  });

  it('a signed-in visitor and a signed-out request never receive the label', async () => {
    const guildId = await enabledHub();
    const joiner = await linkedMember('roknua', '123456789012345678');
    await testApp.request
      .post(`/plugins/pelican/hubs/${guildId}/join`)
      .set(auth(joiner))
      .expect(201);
    const visitor = await memberToken(testApp, 'outsider');
    const res = await testApp.request
      .get(`/guilds/${guildId}`)
      .set(auth(visitor))
      .expect(200);
    expect(JSON.stringify(res.body)).not.toContain('ownerDiscordName');
    expect(JSON.stringify(res.body)).not.toContain('roknua');
    await testApp.request.get(`/guilds/${guildId}`).expect(401);
  });
});
