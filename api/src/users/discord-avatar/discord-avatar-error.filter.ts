import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { Response } from 'express';

/**
 * ROK-2420 D1 "never leak" — every error on the avatar proxy (a 429 from the
 * `avatar` rate tier, a Redis failure, anything thrown) answers with its
 * status, an EMPTY body and `Cache-Control: no-store`. Nest's default JSON
 * echoes `message`; the global filters would send it. A 5xx is still
 * reported to Sentry (server-side only; the request URL is scrubbed of `sig`
 * by `sentry-scrub.helpers.ts`). Headers the throttler already set
 * (`Retry-After`) are kept.
 */
@Catch()
export class DiscordAvatarErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(DiscordAvatarErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    if (status >= 500) {
      Sentry.captureException(exception);
      const msg = exception instanceof Error ? exception.message : 'non-Error';
      this.logger.error(`avatar proxy failed: ${msg}`);
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(status).set('Cache-Control', 'no-store').end();
  }
}
