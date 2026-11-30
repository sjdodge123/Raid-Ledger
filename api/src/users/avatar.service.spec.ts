import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import sharp from 'sharp';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { AvatarService } from './avatar.service';

/** CRC-32 (PNG chunk checksum), table-free bitwise form. */
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A PNG claiming `width` x `height` whose pixel data is truncated to one row. */
function pngTruncated(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const signature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(Buffer.alloc(1 + width * 3))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeService(): AvatarService {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rok-2377-avatar-'));
  const config = {
    get: (key: string) => (key === 'AVATAR_UPLOAD_DIR' ? dir : undefined),
  } as unknown as ConfigService;
  return new AvatarService(config, {} as unknown as Redis);
}

describe('AvatarService.validateAndProcess — decode pixel cap (ROK-2377)', () => {
  it('rejects an image whose header exceeds the 40M pixel cap', async () => {
    const service = makeService();
    const attempt = service.validateAndProcess(pngTruncated(10_000, 10_000));

    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toThrow('Image dimensions too large');
  });

  it('maps an unreadable image body to BadRequestException', async () => {
    const service = makeService();

    await expect(
      service.validateAndProcess(pngTruncated(300, 300)),
    ).rejects.toThrow('Image could not be processed');
  });

  it('turns a normal 300x300 PNG into a 256x256 webp', async () => {
    const service = makeService();
    const png = await sharp({
      create: { width: 300, height: 300, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();

    const out = await service.validateAndProcess(png);
    const meta = await sharp(out).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 256, height: 256 });
  });
});
