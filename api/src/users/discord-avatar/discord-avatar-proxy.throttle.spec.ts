/**
 * ROK-2420 AC13 — the `avatar` rate tier's 429 goes through the proxy's
 * error filter: EMPTY body, `Cache-Control: no-store`, `Retry-After` kept.
 *
 * Controller-level (real `ThrottlerGuard` + real `DiscordAvatarErrorFilter`
 * over HTTP) rather than integration: the shared integration app sets
 * `THROTTLE_DISABLED=true`, which lifts every tier at module load, and no
 * integration spec drives a throttler tier. The handler's limit is lowered
 * to 2 for this file only so the test sends 3 requests, not 601.
 */
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { DiscordAvatarProxyController } from './discord-avatar-proxy.controller';
import { DiscordAvatarSourceService } from './discord-avatar-source.service';
import { DISCORD_AVATAR_IMAGE_LOADER } from './discord-avatar-image.loader';

const LIMIT_KEY = 'THROTTLER:LIMITdefault';
const handler = Object.getOwnPropertyDescriptor(
  DiscordAvatarProxyController.prototype,
  'avatar',
)?.value as object;

let app: INestApplication;
let savedLimit: unknown;

beforeAll(async () => {
  savedLimit = Reflect.getMetadata(LIMIT_KEY, handler);
  Reflect.defineMetadata(LIMIT_KEY, 2, handler);
  const mod = await Test.createTestingModule({
    imports: [
      ThrottlerModule.forRoot({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 60 }],
      }),
    ],
    controllers: [DiscordAvatarProxyController],
    providers: [
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: DiscordAvatarSourceService, useValue: {} },
      { provide: DISCORD_AVATAR_IMAGE_LOADER, useValue: {} },
    ],
  }).compile();
  app = mod.createNestApplication();
  await app.init();
});

afterAll(async () => {
  Reflect.defineMetadata(LIMIT_KEY, savedLimit, handler);
  await app.close();
});

describe('avatar proxy rate tier (ROK-2420 AC13)', () => {
  it('answers past the tier with an empty 429 and no-store', async () => {
    const path = '/discord-avatars/u/42/abcdef012345';
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    for (let i = 0; i < 2; i += 1) {
      expect((await request(server).get(path)).status).toBe(404);
    }
    const res = await request(server).get(path).buffer(true);
    expect(res.status).toBe(429);
    expect(res.text).toBe('');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['retry-after']).toBeDefined();
  });
});
