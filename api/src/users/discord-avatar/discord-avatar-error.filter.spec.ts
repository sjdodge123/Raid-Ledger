import { HttpException, type ArgumentsHost } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Response } from 'express';
import * as Sentry from '@sentry/nestjs';
import { DiscordAvatarErrorFilter } from './discord-avatar-error.filter';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

interface Sent {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  json: boolean;
}

function host(): { host: ArgumentsHost; sent: Sent } {
  const sent: Sent = { status: 0, headers: {}, body: undefined, json: false };
  const res = {
    headersSent: false,
    status(code: number) {
      sent.status = code;
      return res;
    },
    set(k: string, v: string) {
      sent.headers[k] = v;
      return res;
    },
    json() {
      sent.json = true;
      return res;
    },
    end(body?: unknown) {
      sent.body = body;
      return res;
    },
  };
  const h = {
    switchToHttp: () => ({ getResponse: () => res as unknown as Response }),
  };
  return { host: h as unknown as ArgumentsHost, sent };
}

describe('DiscordAvatarErrorFilter (ROK-2420 D1 empty-body errors)', () => {
  const filter = new DiscordAvatarErrorFilter();

  it.each([
    ['a 429 from the avatar rate tier', new ThrottlerException(), 429],
    ['an HttpException with a message', new HttpException('secret', 403), 403],
    ['a thrown Error', new Error('redis down'), 500],
  ])('answers %s with an empty, no-store body', (_n, exception, status) => {
    const { host: h, sent } = host();
    filter.catch(exception, h);
    expect(sent).toEqual({
      status,
      headers: { 'Cache-Control': 'no-store' },
      body: undefined,
      json: false,
    });
  });

  it('reports a 5xx to Sentry but not a 429', () => {
    const capture = jest.mocked(Sentry.captureException);
    capture.mockClear();
    filter.catch(new ThrottlerException(), host().host);
    expect(capture).not.toHaveBeenCalled();
    filter.catch(new Error('boom'), host().host);
    expect(capture).toHaveBeenCalledTimes(1);
  });
});
