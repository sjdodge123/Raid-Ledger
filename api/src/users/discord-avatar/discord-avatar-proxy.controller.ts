import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Res,
  UseFilters,
} from '@nestjs/common';
import { RateLimit } from '../../throttler/rate-limit.decorator';
import { DiscordAvatarErrorFilter } from './discord-avatar-error.filter';
import type { Response } from 'express';
import {
  AVATAR_EXPIRY_PATTERN,
  verifyAvatarSignature,
  type AvatarSignatureScope,
} from './discord-avatar.signer';
import {
  AVATAR_VER_PATTERN,
  DISCORD_AVATAR_ROUTE,
  discordCdnAvatarUrl,
  isDiscordAvatarKind,
  isValidAvatarKey,
  parseAvatarSize,
  type DiscordAvatarKind,
} from './discord-avatar.url';
import { DiscordAvatarSourceService } from './discord-avatar-source.service';
import {
  DISCORD_AVATAR_IMAGE_LOADER,
  type DiscordAvatarImageLoader,
} from './discord-avatar-image.loader';

export const AVATAR_CACHE_IMMUTABLE = 'private, max-age=86400, immutable';
export const AVATAR_CACHE_STALE_VER = 'private, max-age=300';

type QueryValue = string | string[] | undefined;

/** A single string query value; repeated params (arrays) are refused. */
function single(v: QueryValue): string | undefined | null {
  if (v === undefined) return undefined;
  return typeof v === 'string' ? v : null;
}

/** Strict shape check of every signed part; null when any part is malformed. */
function parseScope(
  kind: string,
  key: string,
  ver: string,
  e: string | undefined | null,
): (AvatarSignatureScope & { kind: DiscordAvatarKind }) | null {
  if (!isDiscordAvatarKind(kind) || !isValidAvatarKey(kind, key)) return null;
  if (!AVATAR_VER_PATTERN.test(ver)) return null;
  if (!e || !AVATAR_EXPIRY_PATTERN.test(e)) return null;
  return { kind, key, ver, e: Number(e) };
}

/** Errors carry no body (Nest's JSON would echo `message`) and are never cached. */
function refuse(res: Response, status: 400 | 404 | 502): void {
  res.status(status).set('Cache-Control', 'no-store').end();
}

/** `size` query → enumerated size; a repeated or unknown value → null. */
function sizeOf(raw: QueryValue) {
  const value = single(raw);
  return value === null ? null : parseAvatarSize(value);
}

/** 200 with our own headers only — nothing from upstream is forwarded. */
function serve(res: Response, bytes: Buffer, currentVer: boolean): void {
  res.status(200).set({
    'Content-Type': 'image/webp',
    'Content-Length': String(bytes.length),
    'Cache-Control': currentVer
      ? AVATAR_CACHE_IMMUTABLE
      : AVATAR_CACHE_STALE_VER,
  });
  res.end(bytes);
}

/**
 * ROK-2420 D1 — `GET /discord-avatars/:kind/:key/:ver?size&e&sig`.
 * Public on purpose (an `<img>` cannot send the bearer token): the HMAC
 * signature, minted at read time behind each endpoint's own access check, is
 * the capability. It is checked before any DB/Redis/upstream work, and every
 * refusal (bad/expired sig, unknown kind, malformed key, unknown user) is the
 * same empty 404 — no oracle.
 */
@Controller(DISCORD_AVATAR_ROUTE)
@UseFilters(DiscordAvatarErrorFilter)
export class DiscordAvatarProxyController {
  constructor(
    private readonly sources: DiscordAvatarSourceService,
    @Inject(DISCORD_AVATAR_IMAGE_LOADER)
    private readonly images: DiscordAvatarImageLoader,
  ) {}

  @Get(':kind/:key/:ver')
  @RateLimit('avatar')
  async avatar(
    @Param('kind') kind: string,
    @Param('key') key: string,
    @Param('ver') ver: string,
    @Query('size') sizeRaw: QueryValue,
    @Query('e') eRaw: QueryValue,
    @Query('sig') sigRaw: QueryValue,
    @Res() res: Response,
  ): Promise<void> {
    const size = sizeOf(sizeRaw);
    if (size === null) return refuse(res, 400);
    const scope = parseScope(kind, key, ver, single(eRaw));
    const sig = single(sigRaw);
    if (!scope || !sig || !verifyAvatarSignature(scope, sig, new Date())) {
      return refuse(res, 404);
    }
    const source = await this.sources.resolve(scope.kind, scope.key);
    if (!source) return refuse(res, 404);
    const image = await this.images.load({
      kind: scope.kind,
      key: scope.key,
      ver: source.ver,
      size,
      upstreamUrl: discordCdnAvatarUrl(source, size),
    });
    if (image.status === 'upstream_error') return refuse(res, 502);
    if (image.status !== 'ok') return refuse(res, 404);
    serve(res, image.bytes, source.ver === scope.ver);
  }
}
