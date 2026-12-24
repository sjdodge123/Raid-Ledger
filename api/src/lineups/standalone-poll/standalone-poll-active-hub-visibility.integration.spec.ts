/**
 * ROK-2465 — who gets a hub-tagged poll on the site-wide open-poll list, and
 * the `linkedEvent` a reschedule poll carries, against a real database.
 *
 * Ruling 2026-12-23: a hub poll is listed site-wide for its creator and its
 * match members only. Staff who are neither gain nothing, a hidden hub's poll
 * stays off, and private-poll visibility is unchanged.
 */
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import { truncateAllTables } from '../../common/testing/integration-helpers';
import { must, nonEmpty } from '../../common/testing/narrow';
import * as schema from '../../drizzle/schema';
import { generatePublicSlug } from '../public-lineup-slug.helpers';
import { findActiveStandalonePolls } from './standalone-poll-query.helpers';

const HOUR_MS = 60 * 60 * 1000;

interface PollShape {
  createdBy: number;
  hubId?: number;
  visibility?: 'public' | 'private';
  members?: number[];
  invitees?: number[];
}

let testApp: TestApp;
let seq = 0;

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

async function mkUser(): Promise<number> {
  const [user] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ username: `hub-vis-${++seq}`, role: 'member' })
      .returning(),
    'user',
  );
  return user.id;
}

async function mkHub(hidden = false): Promise<{ id: number; name: string }> {
  const name = `Visibility Hub ${++seq}`;
  const [hub] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: testApp.seed.game.id,
        kind: 'game_community',
        region: 'community',
        source: 'community',
        name,
        nameKey: name.toLowerCase(),
        status: 'active',
        hiddenAt: hidden ? new Date() : null,
      })
      .returning(),
    'hub',
  );
  return { id: hub.id, name };
}

async function insertLineup(shape: PollShape): Promise<number> {
  const [lineup] = nonEmpty(
    await testApp.db
      .insert(schema.communityLineups)
      .values({
        title: `Hub Visibility Poll ${++seq}`,
        status: 'decided',
        visibility: shape.visibility ?? 'public',
        createdBy: shape.createdBy,
        guildId: shape.hubId ?? null,
        includeSchedulingPhase: true,
        phaseDeadline: new Date(Date.now() + 48 * HOUR_MS),
        phaseDurationOverride: { standalone: true },
        publicSlug: generatePublicSlug(),
        publicShareEnabled: false,
      })
      .returning(),
    'lineup',
  );
  return lineup.id;
}

/** An open standalone poll; returns its match id. */
async function mkPoll(shape: PollShape): Promise<number> {
  const lineupId = await insertLineup(shape);
  const [match] = nonEmpty(
    await testApp.db
      .insert(schema.communityLineupMatches)
      .values({
        lineupId,
        gameId: testApp.seed.game.id,
        status: 'scheduling',
        thresholdMet: true,
        voteCount: 1,
      })
      .returning(),
    'match',
  );
  for (const userId of shape.members ?? []) {
    await testApp.db
      .insert(schema.communityLineupMatchMembers)
      .values({ matchId: match.id, userId, source: 'added' });
  }
  for (const userId of shape.invitees ?? []) {
    await testApp.db
      .insert(schema.communityLineupInvitees)
      .values({ lineupId, userId });
  }
  return match.id;
}

async function mkEvent(
  title: string,
  pollId: number,
  cancelled = false,
): Promise<number> {
  const start = Date.now() + 72 * HOUR_MS;
  const [event] = nonEmpty(
    await testApp.db
      .insert(schema.events)
      .values({
        title,
        creatorId: testApp.seed.adminUser.id,
        gameId: testApp.seed.game.id,
        duration: [new Date(start), new Date(start + HOUR_MS)],
        reschedulingPollId: pollId,
        cancelledAt: cancelled ? new Date() : null,
      })
      .returning(),
    'event',
  );
  return event.id;
}

function list(id: number, opts: { isAdmin?: boolean; hubId?: number } = {}) {
  return findActiveStandalonePolls(
    testApp.db,
    { id, isAdmin: opts.isAdmin ?? false },
    opts.hubId === undefined ? {} : { hubId: opts.hubId },
  );
}

async function ids(...args: Parameters<typeof list>): Promise<number[]> {
  return (await list(...args)).map((p) => p.matchId);
}

describe('site-wide open polls — hub-tagged polls (ROK-2465)', () => {
  it('lists a hub poll, with its hub, for its creator', async () => {
    const creator = await mkUser();
    const hub = await mkHub();
    const poll = await mkPoll({ createdBy: creator, hubId: hub.id });
    expect(await list(creator)).toEqual([
      expect.objectContaining({ matchId: poll, hub }),
    ]);
  });

  it('lists a hub poll for a match member', async () => {
    const [creator, member] = [await mkUser(), await mkUser()];
    const hub = await mkHub();
    const poll = await mkPoll({
      createdBy: creator,
      hubId: hub.id,
      members: [creator, member],
    });
    expect(await ids(member)).toEqual([poll]);
  });

  it('hides a hub poll from a non-member and from a non-member admin', async () => {
    const [creator, outsider] = [await mkUser(), await mkUser()];
    const hub = await mkHub();
    const poll = await mkPoll({
      createdBy: creator,
      hubId: hub.id,
      members: [creator],
    });
    // A member of ANOTHER poll must not match this one.
    const own = await mkPoll({ createdBy: outsider, members: [outsider] });
    expect(await ids(creator)).toContain(poll);
    expect(await ids(outsider)).toEqual([own]);
    expect(await ids(outsider, { isAdmin: true })).toEqual([own]);
  });

  it('keeps a hidden hub poll off the list for creator and member', async () => {
    const [creator, member] = [await mkUser(), await mkUser()];
    const hidden = await mkHub(true);
    const shape = { createdBy: creator, members: [creator, member] };
    await mkPoll({ ...shape, hubId: hidden.id });
    const shown = await mkPoll({ ...shape, hubId: (await mkHub()).id });
    expect(await ids(creator)).toEqual([shown]);
    expect(await ids(member)).toEqual([shown]);
  });

  it('still lists an untagged poll for everyone, with hub null', async () => {
    const poll = await mkPoll({ createdBy: await mkUser() });
    expect(await list(await mkUser())).toEqual([
      expect.objectContaining({ matchId: poll, hub: null }),
    ]);
  });
});

describe('site-wide open polls — private hub polls (ROK-2465)', () => {
  it('lists it for an invited member only', async () => {
    const creator = await mkUser();
    const [member, uninvited, outsider] = [
      await mkUser(),
      await mkUser(),
      await mkUser(),
    ];
    const poll = await mkPoll({
      createdBy: creator,
      hubId: (await mkHub()).id,
      visibility: 'private',
      members: [creator, member, uninvited],
      invitees: [member],
    });
    expect(await ids(member)).toEqual([poll]);
    // Membership widens the hub filter, never the private-poll rule.
    expect(await ids(uninvited)).toEqual([]);
    expect(await ids(outsider)).toEqual([]);
  });
});

describe('open polls — linkedEvent (ROK-2465)', () => {
  it('names the event a poll reschedules, site-wide and on the hub list', async () => {
    const creator = await mkUser();
    const hub = await mkHub();
    const poll = await mkPoll({ createdBy: creator, hubId: hub.id });
    const eventId = await mkEvent('Raid night', poll);
    const row = expect.objectContaining({
      matchId: poll,
      hub,
      linkedEvent: { id: eventId, title: 'Raid night' },
    }) as unknown;
    expect(await list(creator)).toEqual([row]);
    expect(await list(await mkUser(), { hubId: hub.id })).toEqual([row]);
  });

  it('is null with no event, and with only a cancelled one', async () => {
    const creator = await mkUser();
    const plain = await mkPoll({ createdBy: creator });
    const cancelled = await mkPoll({ createdBy: creator });
    await mkEvent('Called off', cancelled, true);
    const rows = await list(creator);
    for (const id of [plain, cancelled]) {
      const row = must(
        rows.find((r) => r.matchId === id),
        `poll ${id}`,
      );
      expect(row).toHaveProperty('linkedEvent', null);
    }
  });

  it('lists a poll once when two events point at it', async () => {
    const creator = await mkUser();
    const poll = await mkPoll({ createdBy: creator });
    const first = await mkEvent('First', poll);
    await mkEvent('Second', poll);
    expect(
      (await list(creator)).map((r) => [r.matchId, r.linkedEvent?.id]),
    ).toEqual([[poll, first]]);
  });
});

describe('hub open polls — unchanged by ROK-2465', () => {
  it('lists the hub poll for a non-member and nothing for a hidden hub', async () => {
    const [creator, outsider] = [await mkUser(), await mkUser()];
    const hub = await mkHub();
    const hidden = await mkHub(true);
    const poll = await mkPoll({ createdBy: creator, hubId: hub.id });
    await mkPoll({ createdBy: creator, hubId: hidden.id });
    await mkPoll({ createdBy: creator });
    expect(await ids(outsider, { hubId: hub.id })).toEqual([poll]);
    expect(await ids(creator, { hubId: hidden.id })).toEqual([]);
  });
});
