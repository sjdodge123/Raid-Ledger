/**
 * ROK-2416 — the Twitch link hop and callback set `no-store` +
 * `Referrer-Policy: no-referrer` BEFORE the "verification unavailable" 404
 * (the callback URL carries `code`), and the hop's "expired" landing logs
 * `twitch-link refused reason=nonce` like the callback's refusals do.
 */
import { Logger, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request, Response } from 'express';
import {
  LINK_REQUEST_EXPIRED_MESSAGE,
  LinkNonceService,
} from '../../../auth/link-nonce.service';
import { TwitchLinkController } from './twitch-link.controller';
import { TwitchLinkService } from './twitch-link.service';

const CREDS = { clientId: 'cid', clientSecret: 'csecret' };

function mockRes(): Response {
  return {
    setHeader: jest.fn(),
    redirect: jest.fn(),
    clearCookie: jest.fn(),
  } as unknown as Response;
}

function noCookieReq(): Request {
  return { cookies: {}, headers: {} } as unknown as Request;
}

async function build(creds: typeof CREDS | null): Promise<{
  ctrl: TwitchLinkController;
  consume: jest.Mock;
}> {
  const consume = jest.fn();
  const link = {
    credentials: jest.fn().mockResolvedValue(creds),
    clientUrl: jest.fn().mockResolvedValue('https://raid.test'),
    authorizeUrl: jest.fn().mockResolvedValue('https://id.twitch.tv/x'),
    handleCallback: jest.fn().mockResolvedValue('https://raid.test/done'),
  };
  const mod = await Test.createTestingModule({
    controllers: [TwitchLinkController],
    providers: [
      { provide: TwitchLinkService, useValue: link },
      { provide: LinkNonceService, useValue: { consume } },
    ],
  }).compile();
  return { ctrl: mod.get(TwitchLinkController), consume };
}

const expectNoStore = (res: Response) => {
  expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  expect(res.setHeader).toHaveBeenCalledWith('Referrer-Policy', 'no-referrer');
};

describe('TwitchLinkController (ROK-2416)', () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('callback: sets no-store headers before the unavailable 404', async () => {
    const { ctrl } = await build(null);
    const res = mockRes();
    await expect(
      ctrl.callback(noCookieReq(), res, 'the-code', 'st', undefined),
    ).rejects.toBeInstanceOf(NotFoundException);
    expectNoStore(res);
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it('hop: sets no-store headers before the unavailable 404', async () => {
    const { ctrl } = await build(null);
    const res = mockRes();
    await expect(ctrl.hop('n', noCookieReq(), res)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expectNoStore(res);
  });

  it('hop: an unbound nonce lands on "expired" and logs reason=nonce', async () => {
    const { ctrl, consume } = await build(CREDS);
    const res = mockRes();
    await ctrl.hop('n', noCookieReq(), res);
    expect(consume).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledTimes(1);
    expect(String(jest.mocked(res.redirect).mock.calls[0]?.[0])).toContain(
      encodeURIComponent(LINK_REQUEST_EXPIRED_MESSAGE),
    );
    expect(logSpy).toHaveBeenCalledWith('twitch-link refused reason=nonce');
  });
});
