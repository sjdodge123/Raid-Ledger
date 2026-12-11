import { Test, TestingModule } from '@nestjs/testing';
import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { ChannelBindingConfig } from '@raid-ledger/contract';
import { ChannelBindingsService } from './channel-bindings.service';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CHANNEL_BINDING_EVENTS } from './channel-binding-events';
import { gameAnnouncementPrecedence } from './channel-binding-precedence';
import { ARCHIVED_REROUTE_REFUSED } from './channel-bindings-archived.guard';

// ─── Mock DB chain ──────────────────────────────────────────────────────────

function buildMockDb() {
  const mockInsertReturning = jest.fn();
  const mockInsertValues = jest.fn().mockReturnValue({
    returning: mockInsertReturning,
    onConflictDoNothing: jest.fn().mockResolvedValue(undefined),
  });
  const mockInsert = jest.fn().mockReturnValue({ values: mockInsertValues });
  const mockDeleteReturning = jest.fn();
  const mockDeleteWhere = jest
    .fn()
    .mockReturnValue({ returning: mockDeleteReturning });
  const mockDelete = jest.fn().mockReturnValue({ where: mockDeleteWhere });
  const mockSelectLimit = jest.fn();
  const mockSelectWhere = jest.fn().mockReturnValue({ limit: mockSelectLimit });
  const mockSelectFrom = jest.fn().mockReturnValue({ where: mockSelectWhere });
  const mockSelect = jest.fn().mockReturnValue({ from: mockSelectFrom });
  const mockUpdateReturning = jest.fn();
  const mockUpdateWhere = jest
    .fn()
    .mockReturnValue({ returning: mockUpdateReturning });
  const mockUpdateSet = jest.fn().mockReturnValue({ where: mockUpdateWhere });
  const mockUpdate = jest.fn().mockReturnValue({ set: mockUpdateSet });

  const txDepth = { n: 0 };
  const mockDb = {
    insert: mockInsert,
    delete: mockDelete,
    select: mockSelect,
    update: mockUpdate,
    /** Runs `fn` on the same chain; `inTx` reports whether a call is inside it. */
    transaction: jest.fn(
      async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => {
        txDepth.n += 1;
        try {
          return await fn(mockDb);
        } finally {
          txDepth.n -= 1;
        }
      },
    ),
  };
  return {
    mockDb,
    inTx: () => txDepth.n > 0,
    mockInsertReturning,
    mockInsert,
    mockDelete,
    mockDeleteReturning,
    mockSelect,
    mockSelectFrom,
    mockSelectLimit,
    mockUpdateSet,
    mockUpdateWhere,
    mockUpdateReturning,
  };
}

// ─── ROK-1462 re-bind fixture ───────────────────────────────────────────────

const GUILD = 'guild-123';
const CHANNEL = 'channel-456';

/** A non-default tuning an admin would have set from the web binding form. */
const STORED: ChannelBindingConfig = {
  autoClose: false,
  minPlayers: 7,
  gracePeriod: 120,
};

/**
 * Wire the mock DB as a single-row store with PostgreSQL UPDATE semantics:
 * only the columns named in `.set()` are written; any column the statement
 * omits keeps its stored value. Returns a getter for the row as it stands
 * "in the database" after the write.
 */
/** A stored general-lobby row on the fixture channel. */
function seedRow(): Record<string, unknown> {
  return {
    id: 'uuid-1',
    guildId: GUILD,
    channelId: CHANNEL,
    channelType: 'voice',
    bindingPurpose: 'general-lobby',
    gameId: null,
    recurrenceGroupId: null,
    config: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function seedExistingBinding(
  mocks: ReturnType<typeof buildMockDb>,
  config: ChannelBindingConfig | null,
): () => Record<string, unknown> {
  let row: Record<string, unknown> = {
    id: 'uuid-1',
    guildId: GUILD,
    channelId: CHANNEL,
    channelType: 'voice',
    bindingPurpose: 'general-lobby',
    gameId: null,
    recurrenceGroupId: null,
    config,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  // findExistingBinding → hit, so upsertBinding takes the UPDATE branch.
  mocks.mockSelectLimit.mockResolvedValue([{ id: row.id }]);
  mocks.mockUpdateSet.mockImplementation((set: Record<string, unknown>) => {
    row = { ...row, ...set };
    return { where: () => ({ returning: () => Promise.resolve([row]) }) };
  });
  return () => row;
}

/** The service under Nest DI with the mock DB and a recording emitter. */
async function buildService(
  mocks: ReturnType<typeof buildMockDb>,
  emitter: { emit: jest.Mock },
): Promise<ChannelBindingsService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      ChannelBindingsService,
      { provide: DrizzleAsyncProvider, useValue: mocks.mockDb },
      { provide: EventEmitter2, useValue: emitter },
    ],
  }).compile();
  return module.get(ChannelBindingsService);
}

describe('ChannelBindingsService', () => {
  let service: ChannelBindingsService;
  let mocks: ReturnType<typeof buildMockDb>;
  let emitter: { emit: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    mocks = buildMockDb();
    emitter = { emit: jest.fn() };

    service = await buildService(mocks, emitter);
  });

  describe('detectBehavior', () => {
    it('should detect text channels as game-announcements', () => {
      expect(service.detectBehavior('text')).toBe('game-announcements');
    });

    it('should detect voice channels with game as game-voice-monitor', () => {
      expect(service.detectBehavior('voice', 1)).toBe('game-voice-monitor');
    });

    it('should detect voice channels without game as general-lobby', () => {
      expect(service.detectBehavior('voice')).toBe('general-lobby');
      expect(service.detectBehavior('voice', null)).toBe('general-lobby');
    });
  });

  describe('bind and unbind', () => {
    it('should insert a binding and return it', async () => {
      const mockBinding = {
        id: 'uuid-1',
        guildId: 'guild-123',
        channelId: 'channel-456',
        channelType: 'text',
        bindingPurpose: 'game-announcements',
        gameId: null,
        config: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      // select finds no existing binding → insert path
      mocks.mockSelectLimit.mockResolvedValueOnce([]);
      mocks.mockInsertReturning.mockResolvedValue([mockBinding]);
      const result = await service.bind(
        'guild-123',
        'channel-456',
        'text',
        'game-announcements',
        null,
      );
      expect(result).toEqual({ binding: mockBinding, replacedChannelIds: [] });
      expect(mocks.mockInsert).toHaveBeenCalled();
    });

    // ROK-2450 (Codex P1): a refused bind must not run the series cleanup
    // first, or the series' existing binding is deleted and the series unbound.
    it('refuses a series Quick Play bind before deleting any series binding', async () => {
      mocks.mockDeleteReturning.mockResolvedValue([]); // old order got this far
      const err: unknown = await service
        .bind(
          GUILD,
          CHANNEL,
          'text',
          'quick-play-announcements',
          1,
          undefined,
          'series-1',
        )
        .catch((e: unknown) => e);

      expect(err).toMatchObject({
        response: { code: 'BINDING_QUICK_PLAY_FORBIDS_SERIES' },
      });
      expect(mocks.mockDelete).not.toHaveBeenCalled();
    });

    // ROK-1462 (AC2): unbind() reports the REMOVED purposes so `/unbind` can
    // title its reply `#channel -> Purpose` like `/bind` does.
    it('should return the removed purposes when a binding was removed', async () => {
      mocks.mockDeleteReturning.mockResolvedValue([
        { id: 'uuid-1', bindingPurpose: 'general-lobby' },
      ]);
      const result = await service.unbind('guild-123', 'channel-456');
      expect(result).toEqual(['general-lobby']);
    });

    it('should return an empty array when no binding was found', async () => {
      mocks.mockDeleteReturning.mockResolvedValue([]);
      const result = await service.unbind('guild-123', 'channel-999');
      expect(result).toEqual([]);
    });
  });

  describe('getBindings', () => {
    it('should return all bindings for a guild', async () => {
      const mockBindings = [
        { id: 'uuid-1', guildId: 'guild-123', channelId: 'ch-1' },
        { id: 'uuid-2', guildId: 'guild-123', channelId: 'ch-2' },
      ];
      mocks.mockSelectFrom.mockReturnValue({
        where: jest.fn().mockResolvedValue(mockBindings),
      });
      const result = await service.getBindings('guild-123');
      expect(result).toEqual(mockBindings);
    });
  });

  describe('gameExists', () => {
    function mockSelectChain(resolvedRows: any[]) {
      const limitMock = jest.fn().mockResolvedValue(resolvedRows);
      const orderByMock = jest.fn().mockReturnValue({ limit: limitMock });
      const whereMock = jest
        .fn()
        .mockReturnValue({ limit: limitMock, orderBy: orderByMock });
      const fromMock = jest.fn().mockReturnValue({ where: whereMock });
      mocks.mockSelect.mockReturnValueOnce({ from: fromMock });
      return { orderByMock };
    }

    // ROK-1428 Codex r6 P2: a manual binding can coexist with an auto one;
    // routing must apply the reconcile's precedence, not an unordered LIMIT 1.
    it('orders candidates manual-first, oldest, then id (shared precedence)', async () => {
      const { orderByMock } = mockSelectChain([{ channelId: 'manual-1' }]);
      await service.getChannelForGame('guild-123', 42);
      expect(orderByMock).toHaveBeenCalledWith(...gameAnnouncementPrecedence());
    });

    it('should return true when the game exists', async () => {
      mockSelectChain([{ id: 42 }]);
      const result = await service.gameExists(42);
      expect(result).toBe(true);
    });

    it('should return false when the game does not exist', async () => {
      mockSelectChain([]);
      const result = await service.gameExists(99999);
      expect(result).toBe(false);
    });

    it('should return false when gameId is 0 and no row found', async () => {
      // gameId=0 is falsy but must still be queried — !!undefined is false
      mockSelectChain([]);
      const result = await service.gameExists(0);
      expect(result).toBe(false);
    });

    it('should return true when gameId is 0 and a row is found', async () => {
      // Verifies !!row coercion works correctly when a row is present
      mockSelectChain([{ id: 0 }]);
      const result = await service.gameExists(0);
      expect(result).toBe(true);
    });

    it('should return a boolean (not a row object or undefined)', async () => {
      mockSelectChain([{ id: 5 }]);
      const result = await service.gameExists(5);
      expect(typeof result).toBe('boolean');
    });
  });

  describe('getChannelForGame', () => {
    function mockSelectChain(resolvedRows: any[]) {
      const limitMock = jest.fn().mockResolvedValue(resolvedRows);
      const orderByMock = jest.fn().mockReturnValue({ limit: limitMock });
      const whereMock = jest
        .fn()
        .mockReturnValue({ limit: limitMock, orderBy: orderByMock });
      const fromMock = jest.fn().mockReturnValue({ where: whereMock });
      mocks.mockSelect.mockReturnValueOnce({ from: fromMock });
      return { orderByMock, whereMock };
    }

    // ROK-1428 Codex r6 P2: a manual binding can coexist with an auto one;
    // routing must apply the reconcile's precedence, not an unordered LIMIT 1.
    it('orders candidates manual-first, oldest, then id (shared precedence)', async () => {
      const { orderByMock } = mockSelectChain([{ channelId: 'manual-1' }]);
      await service.getChannelForGame('guild-123', 42);
      expect(orderByMock).toHaveBeenCalledWith(...gameAnnouncementPrecedence());
    });

    // ROK-1428 Codex r8 P2: a manual SERIES row sorts first under manual-first
    // precedence, so it must be excluded — else ordinary game announcements
    // land in the series channel instead of the managed game channel.
    it('excludes series bindings (recurrence_group_id is null), like the lifecycle candidates', async () => {
      const { whereMock } = mockSelectChain([{ channelId: 'managed-1' }]);
      await service.getChannelForGame('guild-123', 42);
      const text = new PgDialect().sqlToQuery(whereMock.mock.calls[0][0]).sql;
      expect(text).toContain('"recurrence_group_id" is null');
    });

    it('should return channel ID when a game binding exists', async () => {
      mockSelectChain([{ channelId: 'channel-789' }]);
      const result = await service.getChannelForGame('guild-123', 42);
      expect(result).toBe('channel-789');
    });

    it('should return null when no game binding exists', async () => {
      mockSelectChain([]);
      const result = await service.getChannelForGame('guild-123', 42);
      expect(result).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // ROK-1462: re-binding an already-bound channel must not destroy its stored
  // tuning. `/bind` calls bind() with NO config (bind.command.ts passes
  // `undefined`), and the UPDATE branch used to coerce that to `{}` — so the
  // admin's "Auto-close off, minPlayers 7, grace 120" was silently reset to
  // defaults on the next `/bind`. Pre-existing behaviour; ROK-1462 only made it
  // visible by printing the settings in the reply.
  // ---------------------------------------------------------------------------
  describe('re-bind config preservation (ROK-1462)', () => {
    /** Seed the stored binding; returns a getter for the persisted row. */
    const seed = (config: ChannelBindingConfig | null) =>
      seedExistingBinding(mocks, config);

    /** Re-bind the same channel the way `/bind` does — no config argument. */
    function rebind(config?: ChannelBindingConfig) {
      return service.bind(
        GUILD,
        CHANNEL,
        'voice',
        'general-lobby',
        null,
        config,
        null,
      );
    }

    it('keeps the stored config when /bind supplies none', async () => {
      const stored = seed(STORED);

      const { binding } = await rebind(undefined);

      expect(binding.config).toEqual(STORED);
      expect(stored().config).toEqual(STORED);
    });

    it('does not write the config column at all when none is supplied', async () => {
      seed(STORED);

      await rebind(undefined);

      const [writeSet] = mocks.mockUpdateSet.mock.calls[0] as [
        Record<string, unknown>,
      ];
      expect(Object.keys(writeSet)).not.toContain('config');
    });

    it('still replaces the stored config when one is supplied', async () => {
      const stored = seed(STORED);

      const replacement: ChannelBindingConfig = {
        autoClose: true,
        minPlayers: 3,
      };
      const { binding } = await rebind(replacement);

      expect(binding.config).toEqual(replacement);
      expect(stored().config).toEqual(replacement);
    });

    it('treats an explicit empty config as a real clear', async () => {
      const stored = seed(STORED);

      const { binding } = await rebind({});

      expect(binding.config).toEqual({});
      expect(stored().config).toEqual({});
    });
  });
});

/** Payloads emitted as CHANNEL_BINDING_EVENTS.CHANGED, in order. */
function announcedVia(emitter: { emit: jest.Mock }): unknown[] {
  return emitter.emit.mock.calls
    .filter(([name]) => name === CHANNEL_BINDING_EVENTS.CHANGED)
    .map(([, payload]) => payload as unknown);
}

describe('ChannelBindingsService — binding writes announce the channel (cache eviction)', () => {
  let service: ChannelBindingsService;
  let mocks: ReturnType<typeof buildMockDb>;
  let emitter: { emit: jest.Mock };

  beforeEach(async () => {
    mocks = buildMockDb();
    emitter = { emit: jest.fn() };
    service = await buildService(mocks, emitter);
  });

  /** Payloads emitted as CHANNEL_BINDING_EVENTS.CHANGED, in order. */

  it('bind announces the bound channel', async () => {
    seedExistingBinding(mocks, STORED);
    await service.bind(GUILD, CHANNEL, 'voice', 'general-lobby', null);
    expect(announcedVia(emitter)).toEqual([{ channelId: CHANNEL }]);
  });

  it('bind announces nothing when the upsert returns no row', async () => {
    mocks.mockSelectLimit.mockResolvedValue([]);
    mocks.mockInsertReturning.mockResolvedValue([]);
    await expect(
      service.bind(GUILD, CHANNEL, 'voice', 'general-lobby', null),
    ).rejects.toThrow(/^Expected .+ to be defined$/);
    expect(announcedVia(emitter)).toEqual([]);
  });

  it('a series re-bind also announces the channel it moved off', async () => {
    seedExistingBinding(mocks, STORED);
    const removed = [{ channelId: 'old-ch' }, { channelId: CHANNEL }];
    mocks.mockDeleteReturning.mockResolvedValueOnce(removed);
    await service.bind(
      GUILD,
      CHANNEL,
      'voice',
      'general-lobby',
      null,
      undefined,
      'series-1',
    );
    expect(announcedVia(emitter)).toEqual([
      { channelId: CHANNEL },
      { channelId: 'old-ch' },
    ]);
  });

  it('unbind announces the channel only when a row was removed', async () => {
    mocks.mockDeleteReturning.mockResolvedValueOnce([]);
    await service.unbind(GUILD, 'channel-999');
    expect(announcedVia(emitter)).toEqual([]);

    mocks.mockDeleteReturning.mockResolvedValueOnce([
      { id: 'uuid-1', bindingPurpose: 'general-lobby' },
    ]);
    await service.unbind(GUILD, CHANNEL);
    expect(announcedVia(emitter)).toEqual([{ channelId: CHANNEL }]);
  });

  it("unbindById announces the deleted row's channel", async () => {
    mocks.mockDeleteReturning.mockResolvedValueOnce([]);
    await service.unbindById('missing');
    expect(announcedVia(emitter)).toEqual([]);

    mocks.mockDeleteReturning.mockResolvedValueOnce([
      { id: 'uuid-1', channelId: 'ch-9' },
    ]);
    await service.unbindById('uuid-1');
    expect(announcedVia(emitter)).toEqual([{ channelId: 'ch-9' }]);
  });

  it('Codex r16 P2: unbindById deletes AND suppresses inside one transaction', async () => {
    const seen: string[] = [];
    mocks.mockDelete.mockImplementationOnce(() => {
      seen.push(`delete inTx=${String(mocks.inTx())}`);
      return { where: () => ({ returning: mocks.mockDeleteReturning }) };
    });
    mocks.mockInsert.mockImplementationOnce(() => {
      seen.push(`suppress inTx=${String(mocks.inTx())}`);
      return {
        values: () => ({ onConflictDoNothing: () => Promise.resolve() }),
      };
    });
    mocks.mockDeleteReturning.mockResolvedValueOnce([
      {
        id: 'uuid-1',
        channelId: 'ch-9',
        guildId: GUILD,
        gameId: 7,
        autoManaged: true,
        recurrenceGroupId: null,
        bindingPurpose: 'game-announcements',
      },
    ]);
    await service.unbindById('uuid-1');
    expect(seen).toEqual(['delete inTx=true', 'suppress inTx=true']);
  });

  it("updateConfig announces the binding's channel after the write", async () => {
    // A series row skips the sibling-conflict query.
    const stored = { ...seedRow(), recurrenceGroupId: 'series-1' };
    mocks.mockSelectLimit.mockResolvedValueOnce([stored]);
    mocks.mockUpdateReturning.mockResolvedValueOnce([stored]);
    await service.updateConfig('uuid-1', { minPlayers: 3 });
    expect(announcedVia(emitter)).toEqual([{ channelId: CHANNEL }]);
  });
});

/**
 * ROK-1428 Codex r12 P2 — the archived guard's pre-read is unlocked, so the
 * UPDATE re-asserts it atomically: a re-point racing the reconcile's archive
 * matches no row and gets the same 400 instead of committing after it.
 */
describe('ChannelBindingsService.updateConfig — archive race (Codex r12 P2)', () => {
  let service: ChannelBindingsService;
  let mocks: ReturnType<typeof buildMockDb>;

  /** Read unlocked as ACTIVE; a series row skips the sibling-conflict query. */
  const ACTIVE_GAME_ROW = {
    ...seedRow(),
    channelType: 'text',
    bindingPurpose: 'game-announcements',
    gameId: 7,
    autoManaged: true,
    lifecycleState: 'active',
    recurrenceGroupId: 'series-1',
  };

  /** The SQL text of the WHERE the UPDATE was issued with. */
  function updateWhereSql(): string {
    const where: unknown = mocks.mockUpdateWhere.mock.calls[0]?.[0];
    if (!(where instanceof SQL)) throw new Error('UPDATE WHERE is not SQL');
    return new PgDialect().sqlToQuery(where).sql;
  }

  beforeEach(async () => {
    mocks = buildMockDb();
    service = await buildService(mocks, { emit: jest.fn() });
  });

  /**
   * The same series row as a voice lobby: a series row may be re-pointed to
   * Activity Monitor, but never to Quick Play Announcements (ROK-2413), so the
   * re-point reaches the archive-race guard instead of the series guard.
   */
  const ACTIVE_VOICE_SERIES_ROW = {
    ...ACTIVE_GAME_ROW,
    channelType: 'voice',
    bindingPurpose: 'general-lobby',
  };

  it('a re-point archived under it matches no row and 400s', async () => {
    mocks.mockSelectLimit.mockResolvedValue([ACTIVE_VOICE_SERIES_ROW]);
    mocks.mockUpdateReturning.mockResolvedValueOnce([]);
    await expect(
      service.updateConfig('uuid-1', {}, 'game-voice-monitor'),
    ).rejects.toThrow(ARCHIVED_REROUTE_REFUSED);
    expect(updateWhereSql()).toContain(`"lifecycle_state" <> 'archived'`);
  });

  it('a game clear is guarded the same way', async () => {
    mocks.mockSelectLimit.mockResolvedValue([ACTIVE_GAME_ROW]);
    mocks.mockUpdateReturning.mockResolvedValueOnce([]);
    await expect(
      service.updateConfig('uuid-1', {}, undefined, {
        gameIdProvided: true,
        gameId: null,
      }),
    ).rejects.toThrow(ARCHIVED_REROUTE_REFUSED);
  });

  it('a config-only patch is unguarded and a vanished row is null', async () => {
    mocks.mockSelectLimit.mockResolvedValueOnce([ACTIVE_GAME_ROW]);
    mocks.mockUpdateReturning.mockResolvedValueOnce([]);
    await expect(
      service.updateConfig('uuid-1', { minPlayers: 3 }),
    ).resolves.toBeNull();
    expect(updateWhereSql()).not.toContain('lifecycle_state');
  });
});
