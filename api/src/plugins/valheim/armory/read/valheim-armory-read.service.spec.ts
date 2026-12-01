/**
 * ROK-1836 D5 (ROK-1837 review) — the sha-keyed blob route resolves a
 * stored `storage_path` only inside the blob root: a tampered `../` row
 * is a 404, never a read outside it.
 */
import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  GuildAccessService,
  type GuildActor,
} from '../../../../guilds/guild-access.service';
import { OwnerDiscordNamesService } from '../../../../discord-bot/member-names/owner-discord-names.service';
import { ValheimArmoryReadRepository } from './valheim-armory-read.repository';
import { ValheimReportedDeathsRepository } from './valheim-reported-deaths.repository';
import { ValheimArmoryReadService } from './valheim-armory-read.service';

const ORIGINAL = process.env.VALHEIM_LINK_BLOB_DIR;
let storagePath: string | null;
const MEMBER: GuildActor = { id: 2, role: 'member' };

async function service(): Promise<ValheimArmoryReadService> {
  const mod = await Test.createTestingModule({
    providers: [
      ValheimArmoryReadService,
      {
        provide: ValheimArmoryReadRepository,
        useValue: {
          findBlobPath: () => Promise.resolve(storagePath),
          findServerHub: () => Promise.resolve(null),
        },
      },
      { provide: ValheimReportedDeathsRepository, useValue: {} },
      { provide: GuildAccessService, useValue: {} },
      { provide: OwnerDiscordNamesService, useValue: {} },
    ],
  }).compile();
  return mod.get(ValheimArmoryReadService);
}

beforeEach(() => {
  process.env.VALHEIM_LINK_BLOB_DIR = '/srv/vh-blobs';
});

afterAll(() => {
  if (ORIGINAL === undefined) delete process.env.VALHEIM_LINK_BLOB_DIR;
  else process.env.VALHEIM_LINK_BLOB_DIR = ORIGINAL;
});

describe('ValheimArmoryReadService.blobPath', () => {
  it('resolves a stored path inside the blob root', async () => {
    storagePath = '7/abc.png';
    expect(await (await service()).blobPath(7, 'abc', MEMBER)).toBe(
      '/srv/vh-blobs/7/abc.png',
    );
  });

  it('404s a storage_path that escapes the blob root', async () => {
    storagePath = '../../etc/passwd';
    await expect(
      (await service()).blobPath(7, 'abc', MEMBER),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
