/**
 * ROK-2383 #46 — the Gallery view gate reads the guild row ONCE for both the
 * "missing" and the "hidden from" 404, and the decision is unchanged for
 * every actor: missing, hidden, non-active, non-member, member and staff.
 */
import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import type * as schema from '../drizzle/schema';
import {
  GuildAccessService,
  type GuildActor,
} from '../guilds/guild-access.service';
import { assertCanViewHubMedia } from './hub-media.access';

const GUILD = 7;
const member: GuildActor = { id: 2, role: 'member' };
const admin: GuildActor = { id: 1, role: 'admin' };

type Row = { hiddenAt: Date | null; status: string };

async function setup(row: Row | undefined, isMember: boolean) {
  const mockDb: MockDb = createDrizzleMock();
  mockDb.limit.mockResolvedValue(row === undefined ? [] : [row]);
  const mockAccess = {
    canView: jest.fn((actor: GuildActor) =>
      Promise.resolve(actor.role === 'admin' || isMember),
    ),
    resolveLadder: jest.fn((actor: GuildActor) =>
      Promise.resolve(actor.role === 'admin' ? 'leader' : 'member'),
    ),
  };
  const module = await Test.createTestingModule({
    providers: [
      { provide: DrizzleAsyncProvider, useValue: mockDb },
      { provide: GuildAccessService, useValue: mockAccess },
    ],
  }).compile();
  const db =
    module.get<PostgresJsDatabase<typeof schema>>(DrizzleAsyncProvider);
  const access = module.get(GuildAccessService);
  const view = (actor: GuildActor) =>
    assertCanViewHubMedia(db, access, actor, GUILD);
  return { mockDb, mockAccess, view };
}

const ACTIVE: Row = { hiddenAt: null, status: 'active' };
const HIDDEN: Row = {
  hiddenAt: new Date('2026-11-01T00:00:00Z'),
  status: 'active',
};
const PROPOSED: Row = { hiddenAt: null, status: 'proposed' };

describe('assertCanViewHubMedia (ROK-2383 #46)', () => {
  it('reads the guild row once for a member of an active hub', async () => {
    const { mockDb, view } = await setup(ACTIVE, true);
    await expect(view(member)).resolves.toEqual({
      canEdit: false,
      isLeader: false,
    });
    expect(mockDb.select).toHaveBeenCalledTimes(1);
  });

  it('404s a missing hub for staff too, without asking the ladder', async () => {
    const { mockAccess, view } = await setup(undefined, true);
    await expect(view(admin)).rejects.toBeInstanceOf(NotFoundException);
    expect(mockAccess.canView).not.toHaveBeenCalled();
  });

  it.each([
    ['hidden', HIDDEN],
    ['non-active', PROPOSED],
  ])('404s a %s hub for a member, with one guild read', async (_l, row) => {
    const { mockDb, mockAccess, view } = await setup(row, true);
    await expect(view(member)).rejects.toBeInstanceOf(NotFoundException);
    expect(mockDb.select).toHaveBeenCalledTimes(1);
    expect(mockAccess.canView).not.toHaveBeenCalled();
  });

  it('lets staff view a hidden hub as leader', async () => {
    const { view } = await setup(HIDDEN, false);
    await expect(view(admin)).resolves.toEqual({
      canEdit: true,
      isLeader: true,
    });
  });

  it('404s a non-member of an active hub', async () => {
    const { view } = await setup(ACTIVE, false);
    await expect(view(member)).rejects.toBeInstanceOf(NotFoundException);
  });
});
