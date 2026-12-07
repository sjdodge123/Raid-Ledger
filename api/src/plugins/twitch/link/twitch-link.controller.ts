/**
 * ROK-2411 — the signed-in Profile "Verify with Twitch" routes. Every hop
 * 404s while the twitch plugin is off or no Twitch app credentials resolve
 * (AC7); the availability check runs BEFORE the impersonation 403.
 *
 * - `POST /auth/twitch/link/start` (JWT, body `{}`) → single-use nonce +
 *   `rl_link_twitch` cookie.
 * - `GET /auth/twitch/link?nonce=` → 302 Twitch authorize (signed state).
 * - `GET /auth/twitch/link/callback` → always 302 to
 *   `/profile/integrations?linked=…&provider=twitch#streaming-links`.
 * - `GET /auth/twitch/link/available` (JWT) → 200 `{ available }`.
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request, Response } from 'express';
import {
  LinkStartRequestSchema,
  type LinkStartResponseDto,
  type TwitchVerifyAvailabilityDto,
} from '@raid-ledger/contract';
import { RateLimit } from '../../../throttler/rate-limit.decorator';
import { setNoStoreLinkHeaders } from '../../../steam/steam-link-headers.helpers';
import {
  LINK_REQUEST_EXPIRED_MESSAGE,
  LinkNonceService,
} from '../../../auth/link-nonce.service';
import {
  consumeBrowserBoundNonce,
  setLinkNonceCookie,
} from '../../../auth/link-nonce-cookie.helpers';
import type { AuthenticatedExpressRequest } from '../../../auth/types';
import { assertNotImpersonating } from '../../../auth/impersonation-guard.helpers';
import type { TwitchAppCredentials } from './twitch-http';
import { twitchLinkResultUrl } from './twitch-link-oauth.helpers';
import { TwitchLinkService } from './twitch-link.service';

@Controller('auth')
export class TwitchLinkController {
  /** Same context + line format as TwitchLinkService's refusal log. */
  private readonly logger = new Logger('TwitchLink');

  constructor(
    private readonly link: TwitchLinkService,
    private readonly linkNonceService: LinkNonceService,
  ) {}

  private async credentialsOr404(): Promise<TwitchAppCredentials> {
    const creds = await this.link.credentials();
    if (!creds) throw new NotFoundException();
    return creds;
  }

  /** POST /auth/twitch/link/start — body `{}` (a `token` field is a 400). */
  @RateLimit('auth')
  @Post('twitch/link/start')
  @UseGuards(AuthGuard('jwt'))
  @HttpCode(HttpStatus.OK)
  async start(
    @Req() req: AuthenticatedExpressRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LinkStartResponseDto> {
    await this.credentialsOr404();
    assertNotImpersonating(req.user);
    const parsed = LinkStartRequestSchema.safeParse(body ?? {});
    if (!parsed.success || parsed.data.returnTo !== undefined) {
      throw new BadRequestException('Invalid request body');
    }
    setNoStoreLinkHeaders(res); // the body carries the nonce
    const minted = this.linkNonceService.mint('twitch', req.user.id);
    setLinkNonceCookie(res, 'twitch', minted.nonce);
    return minted;
  }

  /** GET /auth/twitch/link?nonce= — bound to the minting browser's cookie. */
  @RateLimit('auth')
  @Get('twitch/link')
  async hop(
    @Query('nonce') nonce: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    setNoStoreLinkHeaders(res); // before the 404: the URL carries the nonce
    const creds = await this.credentialsOr404();
    const claims = await consumeBrowserBoundNonce(
      this.linkNonceService,
      'twitch',
      typeof nonce === 'string' ? nonce : undefined,
      req,
      res,
    );
    if (!claims) {
      this.logger.log('twitch-link refused reason=nonce');
      const base = await this.link.clientUrl();
      res.redirect(twitchLinkResultUrl(base, LINK_REQUEST_EXPIRED_MESSAGE));
      return;
    }
    res.redirect(await this.link.authorizeUrl(res, creds, claims.userId));
  }

  /** GET /auth/twitch/link/callback — state, cookie, seed before Twitch. */
  @RateLimit('auth')
  @Get('twitch/link/callback')
  async callback(
    @Req() req: Request,
    @Res() res: Response,
    @Query('code') code: unknown,
    @Query('state') state: unknown,
    @Query('error') error: unknown,
  ): Promise<void> {
    setNoStoreLinkHeaders(res); // before the 404: the URL carries `code`
    await this.credentialsOr404();
    res.redirect(
      await this.link.handleCallback(req, res, { code, state, error }),
    );
  }

  /** GET /auth/twitch/link/available — never 404s (the web needs a boolean). */
  @Get('twitch/link/available')
  @UseGuards(AuthGuard('jwt'))
  async available(): Promise<TwitchVerifyAvailabilityDto> {
    return { available: await this.link.isAvailable() };
  }
}
