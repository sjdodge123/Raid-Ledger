/**
 * ROK-1455 — `LfgInviteService` orchestration: the ORDER of the checks, the
 * refusal SHAPE (D13), and the payload the DM renders from (AC7).
 *
 * The limits themselves are SQL counts and live in
 * `lfg-invite-limits.integration.spec.ts` against a real database; this file
 * mocks the helpers so it can pin what a database cannot — that the locks
 * are taken recipient-then-game, that every recipient-scoped refusal is the
 * SAME opaque body, and that nothing is written once a refusal is found.
 */
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { LfgInviteResponseSchema } from '@raid-ledger/contract';
import type * as schema from '../drizzle/schema';
import type { NotificationService } from '../notifications/notification.service';
import type { SettingsService } from '../settings/settings.service';
import type { PluginRegistryService } from '../plugins/plugin-host/plugin-registry.service';
import {
  LfgInviteService,
  LFG_INVITE_SENT,
  LFG_INVITE_SKIPPED,
} from './lfg-invite.service';
import * as helpers from './lfg-invite.helpers';
import * as query from './lfg-query.helpers';
import * as suggestions from './lfg-suggestions.helpers';
import { lfgGroupLockKey } from './lfg.constants';
import {
  LFG_INVITE_GROUP_CAP,
  LFG_INVITE_GROUP_CAP_CODE,
  LFG_INVITE_GROUP_CAP_MESSAGE,
  LFG_INVITE_INVITER_CAP_MESSAGE,
  LFG_INVITE_INVITER_LIMIT,
  LFG_INVITE_NOTIFICATION_TYPE,
  LFG_INVITE_RECIPIENT_LIMIT,
  LFG_INVITE_SKIP_REASON,
  lfgInviteGameLockKey,
  lfgInviteRecipientLockKey,
} from './lfg-invite.constants';

import { LFG_NOW_SPAWN_THRESHOLD } from '../discord-bot/lfg-now/lfg-now.constants';
jest.mock('./lfg-invite.helpers');
jest.mock('./lfg-query.helpers');
jest.mock('./lfg-suggestions.helpers');

const INVITER = 3;
const RECIPIENT = 8;
const GAME = { id: 7, name: 'Deep Rock Galactic', slug: 'deep-rock' };

const mocked = helpers as jest.Mocked<typeof helpers>;
const mockedQuery = query as jest.Mocked<typeof query>;
const mockedSuggestions = suggestions as jest.Mocked<typeof suggestions>;

interface FakeDb {
  execute: jest.Mock;
  select: jest.Mock;
  transaction: jest.Mock;
  /** Live `now` rows `readGroupHorizon` finds on the group; empty = week. */
  nowRows: Record<string, unknown>[];
}

function buildDb(): FakeDb {
  const fake: FakeDb = {
    execute: jest.fn().mockResolvedValue([]),
    nowRows: [],
    // Two reads reach the real db here: the inviter-name lookup, and
    // `readGroupHorizon`. Only the latter joins `users`, so the join is what
    // tells them apart — no call counting to drift.
    select: jest.fn(() => {
      const chain: Record<string, unknown> = {};
      let joined = false;
      Object.assign(chain, {
        from: () => chain,
        innerJoin: () => {
          joined = true;
          return chain;
        },
        where: () => chain,
        orderBy: () => chain,
        limit: () =>
          Promise.resolve(
            joined
              ? fake.nowRows
              : [{ username: 'host', displayName: 'Host Display' }],
          ),
      });
      return chain;
    }),
    transaction: jest.fn(),
  };
  fake.transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
    fn(fake),
  );
  return fake;
}
let db: FakeDb;
let create: jest.Mock;
let service: LfgInviteService;
/** ROK-2352: the active `lfg-grouping` adapter; null = the fold. */
let adapter: { describeGroup: jest.Mock } | null;

/** Every recipient-scoped check passes; the inviter is in the group. */
function allClear() {
  mockedQuery.requireVisibleGame.mockResolvedValue(
    GAME as unknown as typeof schema.games.$inferSelect,
  );
  mockedQuery.getGroupSummary.mockResolvedValue({
    nowCount: 0,
    playingNow: null,
  } as never);
  mocked.holdsLiveIntent.mockImplementation((_db, userId) =>
    Promise.resolve(userId === INVITER),
  );
  mocked.countGroupInvitesSince.mockResolvedValue(0);
  mocked.countInviterInvitesSince.mockResolvedValue(0);
  mocked.recipientIsEligible.mockResolvedValue(true);
  mocked.recipientHasLinkedDiscord.mockResolvedValue(true);
  mocked.recipientOptedOut.mockResolvedValue(false);
  mocked.findLiveInviteFor.mockResolvedValue(null);
  mocked.countRecipientInvitesSince.mockResolvedValue(0);
  mocked.steamPlaytimeMinutes.mockResolvedValue(null);
  mocked.insertInvite.mockResolvedValue({
    id: 1,
  } as unknown as helpers.LfgInviteRow);
  mockedSuggestions.reasonsForUser.mockResolvedValue(['owns']);
}

beforeEach(() => {
  jest.resetAllMocks();
  db = buildDb();
  create = jest.fn().mockResolvedValue({ id: 'n1' });
  service = new LfgInviteService(
    db as unknown as PostgresJsDatabase<typeof schema>,
    {
      get: jest.fn().mockResolvedValue('https://rl.test/'),
    } as unknown as SettingsService,
    { create } as unknown as NotificationService,
    {
      getAdapter: jest.fn(() => adapter ?? undefined),
    } as unknown as PluginRegistryService,
  );
  adapter = null;
  allClear();
});

describe('LfgInviteService.invite — inviter guards', () => {
  it('rejects a self-invite with 400 before touching the database', async () => {
    await expect(service.invite(INVITER, GAME.id, INVITER)).rejects.toThrow(
      BadRequestException,
    );
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('rejects a caller outside the group with 403', async () => {
    mocked.holdsLiveIntent.mockResolvedValue(false);
    await expect(service.invite(INVITER, GAME.id, RECIPIENT)).rejects.toThrow(
      ForbiddenException,
    );
    expect(db.transaction).not.toHaveBeenCalled();
  });
});

describe('LfgInviteService.invite — the transaction (D4/D5)', () => {
  it('takes the recipient lock FIRST, then the game lock, inside the transaction', async () => {
    await service.invite(INVITER, GAME.id, RECIPIENT);
    const calls = (db.execute.mock.calls as unknown[][]).map((c) =>
      JSON.stringify(c[0]),
    );
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain(lfgInviteRecipientLockKey(RECIPIENT));
    expect(calls[1]).toContain(lfgInviteGameLockKey(GAME.id));
    // Disjoint from the +1 path's key so the two lock families cannot collide.
    expect(lfgInviteGameLockKey(GAME.id)).not.toBe(lfgGroupLockKey(GAME.id));
  });

  it('inserts the row and creates the notification INSIDE the transaction, row first', async () => {
    const order: string[] = [];
    mocked.insertInvite.mockImplementation(() => {
      order.push('insert');
      return Promise.resolve({ id: 1 } as unknown as helpers.LfgInviteRow);
    });
    create.mockImplementation(() => {
      order.push('create');
      return Promise.resolve({ id: 'n1' });
    });
    const res = await service.invite(INVITER, GAME.id, RECIPIENT);
    expect(res).toEqual(LFG_INVITE_SENT);
    expect(order).toEqual(['insert', 'create']);
    expect(mocked.insertInvite).toHaveBeenCalledWith(db, {
      recipientUserId: RECIPIENT,
      inviterUserId: INVITER,
      gameId: GAME.id,
      groupKey: '',
    });
  });

  // The fake db's `transaction` is `fn(fake)` — there is no real transaction
  // here, so this file can only prove PROPAGATION. That the throw actually
  // rolls the `lfg_invites` row back (A4) is a database fact and belongs to
  // `lfg-invite-limits.integration.spec.ts` (M2).
  it('propagates a create() failure out of the transaction callback', async () => {
    create.mockRejectedValue(new Error('dispatch exploded'));
    await expect(service.invite(INVITER, GAME.id, RECIPIENT)).rejects.toThrow(
      'dispatch exploded',
    );
  });
});

describe('LfgInviteService.invite — refusal shape (D13)', () => {
  it('spends the group cap as a 429 carrying the constant message', async () => {
    mocked.countGroupInvitesSince.mockResolvedValue(LFG_INVITE_GROUP_CAP);
    const err = await service
      .invite(INVITER, GAME.id, RECIPIENT)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);
    expect((err as HttpException).message).toBe(LFG_INVITE_GROUP_CAP_MESSAGE);
    // F1: the client cannot tell this from the GLOBAL throttler's 429 without
    // a discriminator, and paints the cap notice + locks the panel on both.
    expect((err as HttpException).getResponse()).toEqual({
      statusCode: 429,
      message: LFG_INVITE_GROUP_CAP_MESSAGE,
      code: LFG_INVITE_GROUP_CAP_CODE,
    });
    expect(mocked.insertInvite).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('sends when the group is ONE under the cap', async () => {
    mocked.countGroupInvitesSince.mockResolvedValue(LFG_INVITE_GROUP_CAP - 1);
    await expect(service.invite(INVITER, GAME.id, RECIPIENT)).resolves.toEqual(
      LFG_INVITE_SENT,
    );
  });
});

describe('LfgInviteService.invite — per-inviter cap (ROK-2326)', () => {
  it('spends the inviter budget as a 429 with its own message and the cap code', async () => {
    mocked.countInviterInvitesSince.mockResolvedValue(LFG_INVITE_INVITER_LIMIT);
    const err = await service
      .invite(INVITER, GAME.id, RECIPIENT)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getResponse()).toEqual({
      statusCode: 429,
      message: LFG_INVITE_INVITER_CAP_MESSAGE,
      code: LFG_INVITE_GROUP_CAP_CODE,
    });
    expect(mocked.insertInvite).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('counts this inviter on this game, after both invite locks are held', async () => {
    const now = new Date('2026-12-02T12:00:00Z');
    let locksHeld = -1;
    mocked.countInviterInvitesSince.mockImplementation(() => {
      locksHeld = db.execute.mock.calls.length;
      return Promise.resolve(0);
    });
    await service.invite(INVITER, GAME.id, RECIPIENT, undefined, now);
    expect(mocked.countInviterInvitesSince).toHaveBeenCalledWith(
      db,
      INVITER,
      GAME.id,
      new Date('2026-12-01T12:00:00Z'),
    );
    expect(locksHeld).toBe(2);
  });

  it('sends when the inviter is ONE under the limit', async () => {
    mocked.countInviterInvitesSince.mockResolvedValue(
      LFG_INVITE_INVITER_LIMIT - 1,
    );
    await expect(service.invite(INVITER, GAME.id, RECIPIENT)).resolves.toEqual(
      LFG_INVITE_SENT,
    );
  });
});

describe('LfgInviteService.invite — recipient-scoped refusals are opaque (D13)', () => {
  const refusals: [string, () => void][] = [
    ['ineligible', () => mocked.recipientIsEligible.mockResolvedValue(false)],
    [
      'unlinked',
      () => mocked.recipientHasLinkedDiscord.mockResolvedValue(false),
    ],
    ['opted out', () => mocked.recipientOptedOut.mockResolvedValue(true)],
    [
      'already in the group',
      () => mocked.holdsLiveIntent.mockResolvedValue(true),
    ],
    [
      'repeat inside the horizon',
      () =>
        mocked.findLiveInviteFor.mockResolvedValue({
          id: 9,
        } as unknown as helpers.LfgInviteRow),
    ],
    [
      'recipient budget spent',
      () =>
        mocked.countRecipientInvitesSince.mockResolvedValue(
          LFG_INVITE_RECIPIENT_LIMIT,
        ),
    ],
  ];

  it.each(refusals)(
    '%s ⇒ the ONE opaque skipped body, and nothing is written',
    async (_label, arrange) => {
      arrange();
      const res = await service.invite(INVITER, GAME.id, RECIPIENT);
      expect(res).toEqual({
        status: 'skipped',
        reason: LFG_INVITE_SKIP_REASON,
      });
      expect(res).toEqual(LFG_INVITE_SKIPPED);
      expect(mocked.insertInvite).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('sends when the recipient is ONE under their budget', async () => {
    mocked.countRecipientInvitesSince.mockResolvedValue(
      LFG_INVITE_RECIPIENT_LIMIT - 1,
    );
    await expect(service.invite(INVITER, GAME.id, RECIPIENT)).resolves.toEqual(
      LFG_INVITE_SENT,
    );
  });

  it('both bodies satisfy the contract schema', () => {
    expect(LfgInviteResponseSchema.safeParse(LFG_INVITE_SENT).success).toBe(
      true,
    );
    expect(LfgInviteResponseSchema.safeParse(LFG_INVITE_SKIPPED).success).toBe(
      true,
    );
  });
});

describe('LfgInviteService.invite — the DM payload (AC7)', () => {
  it('names the inviter, the reasons, the masked group link and the Steam playtime', async () => {
    mocked.steamPlaytimeMinutes.mockResolvedValue(8520);
    await service.invite(INVITER, GAME.id, RECIPIENT);
    expect(mocked.steamPlaytimeMinutes).toHaveBeenCalledWith(
      db,
      RECIPIENT,
      GAME.id,
    );
    expect(create).toHaveBeenCalledWith({
      userId: RECIPIENT,
      type: LFG_INVITE_NOTIFICATION_TYPE,
      title: 'Host Display invited you to play Deep Rock Galactic',
      message: 'Join the group: https://rl.test/lfg/deep-rock',
      payload: {
        gameId: GAME.id,
        gameSlug: 'deep-rock',
        gameName: 'Deep Rock Galactic',
        inviterUserId: INVITER,
        inviterName: 'Host Display',
        reasons: ['owns'],
        urgency: 'week',
        url: 'https://rl.test/lfg/deep-rock',
        playtimeMinutes: 8520,
      },
    });
  });

  it('walk 2: the horizon is the GROUP’s — a week-hand inviter still sends "right now" when ANOTHER member holds a live now hand', async () => {
    const lapsesAt = new Date('2026-09-08T20:45:00.000Z');
    // The inviter is only ever asked whether they are IN the group
    // (`holdsLiveIntent`); their own class is never read. The group's horizon
    // comes from `readGroupHorizon`, which finds this other member's now hand.
    db.nowRows = [{ expiresAt: lapsesAt, ttlMinutes: 60 }];

    await service.invite(INVITER, GAME.id, RECIPIENT);

    const input = create.mock.calls[0][0] as {
      payload: Record<string, unknown>;
    };
    expect(input.payload.urgency).toBe('now');
    expect(input.payload.nowExpiresAt).toBe(lapsesAt.toISOString());
  });

  it("ROK-1619 AC7: marks the payload spawnsNow when the recipient's Join would form the group", async () => {
    mockedQuery.getGroupSummary.mockResolvedValue({
      nowCount: LFG_NOW_SPAWN_THRESHOLD - 1,
      playingNow: null,
    } as never);

    await service.invite(INVITER, GAME.id, RECIPIENT);

    const input = create.mock.calls[0][0] as {
      payload: Record<string, unknown>;
    };
    expect(input.payload.spawnsNow).toBe(true);
  });

  it('ROK-1619 AC7: no spawnsNow key once the group is already live', async () => {
    mockedQuery.getGroupSummary.mockResolvedValue({
      nowCount: LFG_NOW_SPAWN_THRESHOLD - 1,
      playingNow: { eventId: 77 },
    } as never);

    await service.invite(INVITER, GAME.id, RECIPIENT);

    const input = create.mock.calls[0][0] as {
      payload: Record<string, unknown>;
    };
    expect(input.payload).not.toHaveProperty('spawnsNow');
  });

  it('walk 2: a group with no live now hand sends the week horizon and no expiry', async () => {
    db.nowRows = [];

    await service.invite(INVITER, GAME.id, RECIPIENT);

    const input = create.mock.calls[0][0] as {
      payload: Record<string, unknown>;
    };
    expect(input.payload.urgency).toBe('week');
    expect(input.payload).not.toHaveProperty('nowExpiresAt');
  });

  it('leaves playtimeMinutes OFF the payload when there is no steam_library row (AC6: never "0 hrs")', async () => {
    await service.invite(INVITER, GAME.id, RECIPIENT);
    const input = create.mock.calls[0][0] as {
      payload: Record<string, unknown>;
    };
    expect(input.payload).not.toHaveProperty('playtimeMinutes');
  });

  it('carries empty reasons when the recipient has no surviving signal', async () => {
    mockedSuggestions.reasonsForUser.mockResolvedValue([]);
    await service.invite(INVITER, GAME.id, RECIPIENT);
    const input = create.mock.calls[0][0] as { payload: { reasons: string[] } };
    expect(input.payload.reasons).toEqual([]);
  });
});

describe("LfgInviteService.invite — reasons are the recipient's own (ROK-1455)", () => {
  // ROK-1455 smoke S1 failed as:
  //   payload.reasons: expected to include "hearted" (the recipient hearted
  //   the game), got []
  // The recipient HAD hearted the game; they were simply outside the ranked,
  // capped `listSuggestions` result the payload used to look them up in.
  // Reverting to that lookup makes this case report `[] !== ['hearted']`.
  it("reads the RECIPIENT's reasons, not the capped list they fell out of", async () => {
    mockedSuggestions.reasonsForUser.mockResolvedValue(['hearted']);
    // A full, ranked page of OTHER users — the recipient is not on it.
    mockedSuggestions.listSuggestions.mockResolvedValue(
      Array.from({ length: 12 }, (_, i) => ({
        userId: 100 + i,
        username: `other${i}`,
        displayName: null,
        avatarUrl: null,
        reasons: ['played' as const],
        lastPlayedAt: null,
        inviteState: 'none' as const,
      })),
    );

    await service.invite(INVITER, GAME.id, RECIPIENT);

    const input = create.mock.calls[0][0] as { payload: { reasons: string[] } };
    expect(input.payload.reasons).toEqual(['hearted']);
    expect(mockedSuggestions.reasonsForUser).toHaveBeenCalledWith(
      db,
      GAME.id,
      RECIPIENT,
    );
  });
});

describe('LfgInviteService.decline (D12)', () => {
  it('reports whether a live row was stamped', async () => {
    mocked.declineLiveInvite.mockResolvedValueOnce({
      id: 1,
    } as unknown as helpers.LfgInviteRow);
    await expect(service.decline(RECIPIENT, GAME.id)).resolves.toBe(true);
    mocked.declineLiveInvite.mockResolvedValueOnce(null);
    await expect(service.decline(RECIPIENT, GAME.id)).resolves.toBe(false);
  });
});

/**
 * M1 — the preference read itself, un-mocked. `recipientOptedOut` decides
 * whether a row is EVER written, so a channel it fails to notice spends the
 * group cap, the recipient's 24h budget and the no-repeat horizon on a DM that
 * `NotificationService.create` silently drops.
 */
describe('recipientOptedOut — every preference that silences the invite (M1, ROK-2290)', () => {
  const actual = jest.requireActual<typeof helpers>('./lfg-invite.helpers');

  /** A db whose only answer is one `user_notification_preferences` row. */
  function prefsDb(prefs: unknown) {
    const chain = {
      from: () => chain,
      where: () => chain,
      limit: () => Promise.resolve(prefs === undefined ? [] : [{ prefs }]),
    };
    return { select: () => chain } as unknown as Parameters<
      typeof actual.recipientOptedOut
    >[0];
  }

  async function optedOut(prefs: unknown): Promise<boolean> {
    return actual.recipientOptedOut(prefsDb(prefs), RECIPIENT);
  }

  it('inApp:false with discord:true SENDS — create() keeps a hidden row and DMs (ROK-2290)', async () => {
    const prefs = {
      [LFG_INVITE_NOTIFICATION_TYPE]: { inApp: false, discord: true },
    };
    expect(`inApp:false,discord:true ⇒ optedOut=${await optedOut(prefs)}`).toBe(
      'inApp:false,discord:true ⇒ optedOut=false',
    );
  });

  it('both channels off is an opt-out', async () => {
    const prefs = {
      [LFG_INVITE_NOTIFICATION_TYPE]: { inApp: false, discord: false },
    };
    await expect(optedOut(prefs)).resolves.toBe(true);
  });

  it('discord:false is still an opt-out', async () => {
    const prefs = {
      [LFG_INVITE_NOTIFICATION_TYPE]: { inApp: true, discord: false },
    };
    await expect(optedOut(prefs)).resolves.toBe(true);
  });

  it('both channels on, a missing key and a missing row all SEND (D2, T-A9)', async () => {
    const on = {
      [LFG_INVITE_NOTIFICATION_TYPE]: { inApp: true, discord: true },
    };
    await expect(optedOut(on)).resolves.toBe(false);
    await expect(optedOut({ lfg_invite: { inApp: false } })).resolves.toBe(
      false,
    );
    await expect(optedOut(undefined)).resolves.toBe(false);
  });
});

describe('LfgInviteService.invite — ROK-2352 group scope', () => {
  it('folded game: membership, cap and row cover the whole game, row keyed ""', async () => {
    await service.invite(INVITER, GAME.id, RECIPIENT, 'dungeon:36');
    expect(mocked.holdsLiveIntent).toHaveBeenCalledWith(
      db,
      INVITER,
      GAME.id,
      expect.any(Date),
      null,
    );
    expect(mocked.countGroupInvitesSince).toHaveBeenCalledWith(
      db,
      GAME.id,
      expect.any(Date),
      null,
    );
    expect(mocked.insertInvite).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ groupKey: '' }),
    );
  });

  it('grouped game: ?group scopes membership, the recipient check, the cap and the row', async () => {
    adapter = { describeGroup: jest.fn() };
    await service.invite(INVITER, GAME.id, RECIPIENT, 'dungeon:36');
    const scopes = mocked.holdsLiveIntent.mock.calls.map((c) => [c[1], c[4]]);
    expect(scopes).toEqual([
      [INVITER, 'dungeon:36'],
      [RECIPIENT, 'dungeon:36'],
    ]);
    expect(mocked.countGroupInvitesSince).toHaveBeenCalledWith(
      db,
      GAME.id,
      expect.any(Date),
      'dungeon:36',
    );
    expect(mocked.insertInvite).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ groupKey: 'dungeon:36' }),
    );
  });

  it('grouped game with no ?group: the "any" group ""', async () => {
    adapter = { describeGroup: jest.fn() };
    await service.invite(INVITER, GAME.id, RECIPIENT);
    expect(mocked.countGroupInvitesSince).toHaveBeenCalledWith(
      db,
      GAME.id,
      expect.any(Date),
      '',
    );
  });
});

describe('LfgInviteService.invite — ROK-2352 per-group repeat block', () => {
  const repeatRow = { id: 9 } as unknown as helpers.LfgInviteRow;

  it('grouped game: the repeat read is scoped to the invited group', async () => {
    adapter = { describeGroup: jest.fn() };
    await expect(
      service.invite(INVITER, GAME.id, RECIPIENT, 'dungeon:36'),
    ).resolves.toEqual(LFG_INVITE_SENT);
    expect(mocked.findLiveInviteFor).toHaveBeenCalledWith(
      db,
      RECIPIENT,
      GAME.id,
      expect.any(Date),
      'dungeon:36',
    );
  });

  it('grouped game: a live invite to THIS group is the opaque skip, nothing written', async () => {
    adapter = { describeGroup: jest.fn() };
    mocked.findLiveInviteFor.mockImplementation((_db, _r, _g, _h, scope) =>
      Promise.resolve(scope === 'dungeon:36' ? repeatRow : null),
    );
    await expect(
      service.invite(INVITER, GAME.id, RECIPIENT, 'dungeon:36'),
    ).resolves.toEqual(LFG_INVITE_SKIPPED);
    expect(mocked.insertInvite).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('grouped game: a live invite to ANOTHER group does not block this one', async () => {
    adapter = { describeGroup: jest.fn() };
    mocked.findLiveInviteFor.mockImplementation((_db, _r, _g, _h, scope) =>
      Promise.resolve(scope === 'dungeon:36' ? repeatRow : null),
    );
    await expect(
      service.invite(INVITER, GAME.id, RECIPIENT, 'dungeon:389'),
    ).resolves.toEqual(LFG_INVITE_SENT);
    expect(mocked.insertInvite).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ groupKey: 'dungeon:389' }),
    );
  });

  it('folded game: the repeat read covers the whole game (null scope)', async () => {
    await service.invite(INVITER, GAME.id, RECIPIENT, 'dungeon:36');
    expect(mocked.findLiveInviteFor).toHaveBeenCalledWith(
      db,
      RECIPIENT,
      GAME.id,
      expect.any(Date),
      null,
    );
  });
});
