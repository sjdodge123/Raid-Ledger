/**
 * ROK-2383 review NIT — the D8 gate of `SteamStatsReadService.read` reads the
 * guild row ONCE (`findHubVisibility`) to answer both "missing" and "hidden
 * from", with the same 404 decisions as before.
 */
import { NotFoundException } from '@nestjs/common';
import { createDrizzleMock } from '../../../common/testing/drizzle-mock';
import type { GuildActor } from '../../../guilds/guild-access.service';
import { SteamStatsReadService } from './steam-stats-read.service';

const MEMBER: GuildActor = { id: 5, role: 'member' };
const ADMIN: GuildActor = { id: 1, role: 'admin' };

function setup(
  guild: { hiddenAt: Date | null; status: string } | undefined,
  canView = true,
) {
  const db = createDrizzleMock();
  db.limit.mockResolvedValue(guild === undefined ? [] : [guild]);
  const access = { canView: jest.fn().mockResolvedValue(canView) };
  const repo = { hubTarget: jest.fn().mockResolvedValue(undefined) };
  const service = new SteamStatsReadService(
    db as never,
    access as never,
    {} as never,
    repo as never,
  );
  return { db, access, repo, service };
}

const ACTIVE = { hiddenAt: null, status: 'active' };

describe('SteamStatsReadService.read — hub gate (ROK-2383)', () => {
  it('reads the guild row once for a visible hub and passes a member', async () => {
    const s = setup(ACTIVE);
    await expect(s.service.read(MEMBER, 9)).resolves.toEqual({
      available: false,
    });
    expect(s.db.select).toHaveBeenCalledTimes(1);
    expect(s.repo.hubTarget).toHaveBeenCalledWith(9);
  });

  it('404s a missing hub, even for staff', async () => {
    const s = setup(undefined);
    await expect(s.service.read(ADMIN, 9)).rejects.toThrow(
      new NotFoundException('Guild not found'),
    );
    expect(s.access.canView).not.toHaveBeenCalled();
  });

  it('404s a hidden hub for a non-staff member', async () => {
    const s = setup({ hiddenAt: new Date(), status: 'active' });
    await expect(s.service.read(MEMBER, 9)).rejects.toThrow(NotFoundException);
    expect(s.db.select).toHaveBeenCalledTimes(1);
  });

  it('404s a non-active (proposed) hub for a non-staff member', async () => {
    const s = setup({ hiddenAt: null, status: 'proposed' });
    await expect(s.service.read(MEMBER, 9)).rejects.toThrow(NotFoundException);
  });

  it('lets staff through a hidden hub', async () => {
    const s = setup({ hiddenAt: new Date(), status: 'archived' });
    await expect(s.service.read(ADMIN, 9)).resolves.toEqual({
      available: false,
    });
  });

  it('404s a visible hub the actor cannot view', async () => {
    const s = setup(ACTIVE, false);
    await expect(s.service.read(MEMBER, 9)).rejects.toThrow(NotFoundException);
    expect(s.repo.hubTarget).not.toHaveBeenCalled();
  });
});
