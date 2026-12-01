/**
 * ROK-2387 — roster insights carry `ownerDiscordNames` (characterId → the
 * owner's linked Discord name) for members/staff only. The test app's bot is
 * offline, so the label is the stored @username fallback.
 */
import * as bcrypt from 'bcrypt';
import { WowRosterInsightsSchema } from '@raid-ledger/contract';
import { getTestApp, type TestApp } from '../../../../common/testing/test-app';
import { nonEmpty } from '../../../../common/testing/narrow';
import * as schema from '../../../../drizzle/schema';
import { PluginRegistryService } from '../../../plugin-host/plugin-registry.service';

type Who = 'linked' | 'localonly' | 'outsider';
const SNAP = new Date('2026-11-04T20:00:00.000Z');
const DISCORD_IDS: Record<Who, string | null> = {
  linked: '123456789012345678',
  localonly: null,
  outsider: '223456789012345678',
};

let testApp: TestApp;
let guildId: number;
const tokens = {} as Record<Who, string>;
const charIds = {} as Record<Who, string>;

async function insertGuild(): Promise<number> {
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: testApp.seed.game.id,
        region: 'us',
        name: 'Owner Names',
        nameKey: 'owner names',
        source: 'addon_import',
        lastSnapshotAt: SNAP,
      })
      .returning(),
    'guild',
  );
  return g.id;
}

/** A local-login user + main character; non-outsiders get a roster row. */
async function seedUser(who: Who): Promise<void> {
  const email = `${who}@owner-names.test`;
  const [user] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({
        discordId: DISCORD_IDS[who] ?? `local:${email}`,
        username: `${who}_discord`,
        role: 'member',
      })
      .returning(),
    'user',
  );
  await testApp.db.insert(schema.localCredentials).values({
    email,
    passwordHash: await bcrypt.hash('TestPassword123!', 4),
    userId: user.id,
  });
  const guid = `Player-7-${who}`;
  const [char] = nonEmpty(
    await testApp.db
      .insert(schema.characters)
      .values({
        userId: user.id,
        gameId: testApp.seed.game.id,
        name: who,
        class: 'Mage',
        level: 60,
        addonGuid: guid,
        gameVariant: 'wow_forever',
        ruleset: 'normal',
        isMain: true,
      })
      .returning(),
    'character',
  );
  charIds[who] = char.id;
  if (who !== 'outsider')
    await testApp.db.insert(schema.guildMembers).values({
      guildId,
      guid,
      characterName: who,
      level: 60,
      class: 'Mage',
      rankIndex: 2,
      rankName: 'Raider',
      source: 'addon_import',
      lastSeenAt: SNAP,
    });
  const res = await testApp.request
    .post('/auth/local')
    .send({ email, password: 'TestPassword123!' });
  tokens[who] = res.body.access_token as string;
}

const insights = (who: Who | null) => {
  const req = testApp.request.get(
    `/plugins/wow/guilds/${guildId}/roster-insights`,
  );
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};

beforeAll(async () => {
  testApp = await getTestApp();
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('blizzard');
  await registry.activate('blizzard');
  guildId = await insertGuild();
  await seedUser('linked');
  await seedUser('localonly');
  await seedUser('outsider');
});

describe('ROK-2387 roster insights — owner Discord names', () => {
  it('a member gets the linked owner label keyed by characterId; no label for a local-only owner', async () => {
    const res = await insights('localonly');
    expect(res.status).toBe(200);
    const dto = WowRosterInsightsSchema.parse(res.body);
    expect(dto.ownerDiscordNames).toEqual({
      [charIds.linked]: 'linked_discord',
    });
  });

  it('a signed-in visitor never receives the labels', async () => {
    const res = await insights('outsider');
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('ownerDiscordNames');
    expect(JSON.stringify(res.body)).not.toContain('linked_discord');
  });

  it('a signed-out request is refused', async () => {
    expect((await insights(null)).status).toBe(401);
  });
});
