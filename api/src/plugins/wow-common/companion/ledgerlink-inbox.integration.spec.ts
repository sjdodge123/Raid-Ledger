/**
 * ROK-2460 §2c — `GET /companion/v1/ledgerlink-inbox` against a real
 * database: an officer's device gets the hub MOTD only while the game is
 * behind and the ROK-2458 switch is on; a plain member, a non-member admin
 * and an officer's other (non-editable) hub get nothing; device bearer only
 * (revoked / session JWT / none → 401); plugin off → 200 empty; every
 * answer parses through `LedgerlinkInboxSchema` and repeats byte for byte.
 */
import { createHash } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { LedgerlinkInboxSchema } from '@raid-ledger/contract';
import { loginAsAdmin } from '../../../common/testing/integration-helpers';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { must, nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import {
  bearer,
  expireLimiterWindows,
  linkDevice,
  makeUser,
} from '../../../companion/devices/testing/companion-link.helpers';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';

const SNAP = new Date('2026-11-08T20:00:00.000Z');
const PATH = '/companion/v1/ledgerlink-inbox';
const HUB_MOTD = 'Raid Thursday 20:00\nBring flasks';
const HUB_AT = new Date('2026-12-01T10:00:00.123Z');
const EARLIER = new Date('2026-11-30T10:00:00.000Z');
const LATER = new Date('2026-12-02T10:00:00.000Z');

type Who = 'officer' | 'plain' | 'admin';

let testApp: TestApp;
let guildA: number;
let guildB: number;
const jwts = new Map<Who, string>();
const devices = new Map<Who, { token: string; deviceId: number }>();
const jwtOf = (who: Who) => must(jwts.get(who), `jwt of ${who}`);
const deviceOf = (who: Who) => must(devices.get(who), `device of ${who}`);

async function insertGuild(name: string): Promise<number> {
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: testApp.seed.game.id,
        kind: 'wow_guild',
        region: 'eu',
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

/** A user with a GUID-linked character and a member row in each guild. */
async function seedMember(who: Who, guildIds: number[]): Promise<number[]> {
  const user = await makeUser(testApp, `inbox-${who}`);
  jwts.set(who, user.token);
  const guid = `Player-1-inbox-${who}`;
  await testApp.db.insert(schema.characters).values({
    userId: user.id,
    gameId: testApp.seed.game.id,
    name: `inbox${who}`,
    addonGuid: guid,
    role: 'dps',
    isMain: true,
  });
  const rows = await testApp.db
    .insert(schema.guildMembers)
    .values(
      guildIds.map((guildId) => ({
        guildId,
        guid,
        characterName: `inbox${who}`,
        rankIndex: 3,
        rankName: 'Rank 3',
        source: 'addon_import' as const,
        lastSeenAt: SNAP,
      })),
    )
    .returning({ id: schema.guildMembers.id });
  return rows.map((r) => r.id);
}

interface ProfileSpec {
  follows?: boolean;
  motd?: string | null;
  gameMotd?: string | null;
  gameAt?: Date | null;
  ackAt?: Date | null;
}

async function setProfile(guildId: number, p: ProfileSpec = {}): Promise<void> {
  const values = {
    motdFollowsEvents: p.follows ?? true,
    ingameMotd: p.motd === undefined ? HUB_MOTD : p.motd,
    ingameMotdUpdatedAt: HUB_AT,
    gameMotd: p.gameMotd ?? null,
    gameMotdReportedAt: p.gameAt ?? null,
    gameMotdAcknowledgedAt: p.ackAt ?? null,
  };
  await testApp.db
    .insert(schema.guildProfiles)
    .values({ guildId, ...values })
    .onConflictDoUpdate({ target: schema.guildProfiles.guildId, set: values });
}

const call = (token?: string) => {
  const req = testApp.request.get(PATH);
  return token === undefined ? req : req.set(bearer(token));
};

/** 200, `no-store`, schema-valid; returns the parsed body. */
async function inboxOf(who: Who) {
  const res = await call(deviceOf(who).token);
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  return LedgerlinkInboxSchema.parse(res.body);
}

const hubIds = async (who: Who) =>
  (await inboxOf(who)).guilds.map((g) => g.hubGuildId);

beforeAll(async () => {
  testApp = await getTestApp();
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('blizzard');
  await registry.activate('blizzard');
  guildA = await insertGuild('Inbox Alpha');
  guildB = await insertGuild('Inbox Bravo');
  const [officerInA] = nonEmpty(
    await seedMember('officer', [guildA, guildB]),
    'officer member',
  );
  await seedMember('plain', [guildA]);
  await testApp.db
    .insert(schema.guildEditors)
    .values({ guildId: guildA, kind: 'member', guildMemberId: officerInA });
  jwts.set('admin', await loginAsAdmin(testApp.request, testApp.seed));
  for (const who of ['officer', 'plain', 'admin'] as const) {
    expireLimiterWindows(testApp);
    devices.set(who, await linkDevice(testApp, jwtOf(who)));
  }
});

/** Randomized order: plugin on, no profile rows for either guild. */
beforeEach(async () => {
  await testApp.app.get(PluginRegistryService).activate('blizzard');
  await testApp.db
    .delete(schema.guildProfiles)
    .where(inArray(schema.guildProfiles.guildId, [guildA, guildB]));
});

describe('GET ledgerlink-inbox — what an officer gets (2c 1-4)', () => {
  it('switch on, never reported: one entry for A with the hub MOTD, hash, region, name key', async () => {
    await setProfile(guildA);
    const inbox = await inboxOf('officer');
    expect(inbox).toEqual({
      inboxVersion: 1,
      guilds: [
        {
          hubGuildId: guildA,
          region: 'eu',
          guildName: 'Inbox Alpha',
          guildNameKey: 'inbox alpha',
          realm: null,
          motd: HUB_MOTD,
          motdSha256: createHash('sha256')
            .update(HUB_MOTD, 'utf8')
            .digest('hex'),
          hubUpdatedAt: HUB_AT.toISOString(),
        },
      ],
    });
  });

  it('the game already shows the hub text → empty', async () => {
    await setProfile(guildA, { gameMotd: HUB_MOTD, gameAt: LATER });
    expect(await hubIds('officer')).toEqual([]);
  });

  it('game differs and the hub is newer → entry', async () => {
    await setProfile(guildA, { gameMotd: 'old text', gameAt: EARLIER });
    expect(await hubIds('officer')).toEqual([guildA]);
  });

  it('game differs and is newer: not acked ("Changed in game") → empty; acked → entry', async () => {
    await setProfile(guildA, { gameMotd: 'typed in game', gameAt: LATER });
    expect(await hubIds('officer')).toEqual([]);
    await setProfile(guildA, {
      gameMotd: 'typed in game',
      gameAt: LATER,
      ackAt: LATER,
    });
    expect(await hubIds('officer')).toEqual([guildA]);
  });

  it('switch off → empty even with a different report', async () => {
    await setProfile(guildA, {
      follows: false,
      gameMotd: 'old text',
      gameAt: EARLIER,
    });
    expect(await hubIds('officer')).toEqual([]);
  });

  it('no hub MOTD → empty', async () => {
    await setProfile(guildA, { motd: null });
    expect(await hubIds('officer')).toEqual([]);
  });
});

describe('GET ledgerlink-inbox — who gets it (2c 5-6)', () => {
  it('a plain member gets nothing for a behind hub', async () => {
    await setProfile(guildA);
    expect(await hubIds('plain')).toEqual([]);
  });

  it('an admin who is not a member gets nothing (D5)', async () => {
    await setProfile(guildA);
    await setProfile(guildB);
    expect(await hubIds('admin')).toEqual([]);
  });

  it('an officer of A who is a plain member of B gets only A', async () => {
    await setProfile(guildA);
    await setProfile(guildB);
    expect(await hubIds('officer')).toEqual([guildA]);
  });
});

describe('GET ledgerlink-inbox — auth and plugin (2c 7-8)', () => {
  it('no header, a session JWT and a revoked device token are 401 unauthorized', async () => {
    expect((await call()).status).toBe(401);
    const session = await call(jwtOf('officer'));
    expect([session.status, session.body.code]).toEqual([401, 'unauthorized']);
    expireLimiterWindows(testApp);
    const spare = await linkDevice(testApp, jwtOf('plain'));
    const revoke = await testApp.request
      .delete(`/companion/v1/devices/${spare.deviceId}`)
      .set(bearer(jwtOf('plain')));
    expect(revoke.status).toBe(204);
    const revoked = await call(spare.token);
    expect([revoked.status, revoked.body.code]).toEqual([401, 'unauthorized']);
  });

  it('plugin blizzard inactive → 200 with the empty inbox', async () => {
    await setProfile(guildA);
    expect(await hubIds('officer')).toEqual([guildA]);
    const registry = testApp.app.get(PluginRegistryService);
    await registry.deactivate('blizzard');
    try {
      expect(await inboxOf('officer')).toEqual({ inboxVersion: 1, guilds: [] });
    } finally {
      // The shared teardown closes the DB before a file-level afterAll runs,
      // so the plugin is switched back on here.
      await registry.activate('blizzard');
    }
  });
});

describe('GET ledgerlink-inbox — stable bytes (2c 9)', () => {
  it('two calls with no change return identical bytes', async () => {
    await setProfile(guildA);
    const first = await call(deviceOf('officer').token);
    const second = await call(deviceOf('officer').token);
    expect(first.status).toBe(200);
    expect(second.text).toBe(first.text);
    expect(
      LedgerlinkInboxSchema.safeParse(JSON.parse(first.text)).success,
    ).toBe(true);
  });
});
