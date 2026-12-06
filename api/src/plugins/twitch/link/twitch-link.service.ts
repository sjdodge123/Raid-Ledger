/**
 * ROK-2411 — "a player proves they own their Twitch channel by signing in
 * with Twitch". Availability, the authorize redirect and the callback
 * pipeline (spec "API Changes" 3, steps 1–12):
 *
 * signed state → this browser's `rl_link_state_twitch` → seed spent once →
 * Cancel → code present → account re-check → availability re-check →
 * exchange/validate/revoke (`twitch-http.ts`) → write → landing.
 *
 * Logs only `twitch-link ok user=<id>`, `twitch-link refused reason=<r>`
 * and `twitch-link exchange failed status=<n>` — never the code, state,
 * nonce, tokens, Twitch login or Twitch user id, or `error_description`.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Request, Response } from 'express';
import Redis from 'ioredis';
import {
  TWITCH_LINK_CANCELLED_MESSAGE,
  TWITCH_LINK_FAILED_MESSAGE,
  TWITCH_LINK_TAKEN_MESSAGE,
} from '@raid-ledger/contract';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { SettingsService } from '../../../settings/settings.service';
import {
  getClientUrl,
  resolveDiscordCallbackUrl,
} from '../../../settings/settings-bot.helpers';
import { LINK_REQUEST_EXPIRED_MESSAGE } from '../../../auth/link-nonce.service';
import {
  assertLinkStateBoundToBrowser,
  bindLinkStateToBrowser,
} from '../../../auth/link-state-cookie.helpers';
import { signinRefusalFor } from '../../../auth/google-signin/google-signin-claims.helpers';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { TwitchAppTokenService } from '../live/twitch-app-token.service';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import {
  TwitchHttpError,
  verifyTwitchCode,
  type TwitchAppCredentials,
} from './twitch-http';
import {
  TWITCH_LINK_SEED_PREFIX,
  TWITCH_LINK_STATE_TTL_SECONDS,
  buildTwitchAuthorizeUrl,
  signTwitchLinkState,
  twitchLinkRedirectUri,
  twitchLinkResultUrl,
  verifyTwitchLinkState,
  type TwitchIdentity,
  type TwitchLinkState,
} from './twitch-link-oauth.helpers';
import {
  isForeignKeyViolation,
  verifyTwitchLink,
} from './twitch-link-write.helpers';

type Db = PostgresJsDatabase<typeof schema>;

export interface TwitchLinkQuery {
  code: unknown;
  state: unknown;
  error: unknown;
}

interface Refusal {
  message: string;
  reason: string;
}

@Injectable()
export class TwitchLinkService {
  private readonly logger = new Logger('TwitchLink');
  /**
   * Private, secretless signer: the purpose JWT helpers always pass their
   * own derived secret. Not registered as a provider, so the app-wide
   * `JwtService` (access tokens) is never shadowed.
   */
  private readonly jwt = new JwtService({});

  constructor(
    private readonly registry: PluginRegistryService,
    private readonly appToken: TwitchAppTokenService,
    private readonly settings: SettingsService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
  ) {}

  /** Plugin active AND Twitch app credentials resolvable; else null. */
  async credentials(): Promise<TwitchAppCredentials | null> {
    if (!this.registry.isActive(TWITCH_PLUGIN_ID)) return null;
    return this.appToken.resolveCredentials();
  }

  async isAvailable(): Promise<boolean> {
    return (await this.credentials()) !== null;
  }

  async clientUrl(): Promise<string> {
    return (await getClientUrl(this.settings)).replace(/\/+$/, '');
  }

  /** Same derivation at the hop and the exchange (Twitch matches exactly). */
  async redirectUri(): Promise<string> {
    const [discordCallback, clientUrl] = await Promise.all([
      resolveDiscordCallbackUrl(this.settings),
      getClientUrl(this.settings),
    ]);
    return twitchLinkRedirectUri(discordCallback, clientUrl);
  }

  /** The hop: bind this browser, sign the state, build the authorize URL. */
  async authorizeUrl(
    res: Response,
    creds: TwitchAppCredentials,
    userId: number,
  ): Promise<string> {
    const r = bindLinkStateToBrowser(res, 'twitch');
    const { state } = signTwitchLinkState(this.jwt, { r, uid: userId });
    return buildTwitchAuthorizeUrl({
      clientId: creds.clientId,
      redirectUri: await this.redirectUri(),
      state,
    });
  }

  /** The callback: returns the absolute landing URL to redirect to. */
  async handleCallback(
    req: Request,
    res: Response,
    q: TwitchLinkQuery,
  ): Promise<string> {
    const base = await this.clientUrl();
    const state = this.verifyBoundState(req, res, q.state);
    if (!state) return this.refuse(base, expired('state'));
    const blocked = await this.preExchangeRefusal(state, q);
    if (blocked) return this.refuse(base, blocked);
    const creds = await this.credentials();
    if (!creds) return this.refuse(base, failed('unavailable'));
    const identity = await this.identify(creds, String(q.code));
    if ('reason' in identity) return this.refuse(base, identity);
    const refused = await this.write(state.uid, identity);
    if (refused) return this.refuse(base, refused);
    this.logger.log(`twitch-link ok user=${state.uid}`);
    return twitchLinkResultUrl(base);
  }

  /** Steps 1–2: a signed state this browser was bound to; else null. */
  private verifyBoundState(
    req: Request,
    res: Response,
    token: unknown,
  ): TwitchLinkState | null {
    const state = verifyTwitchLinkState(this.jwt, token);
    if (!state) return null;
    try {
      assertLinkStateBoundToBrowser(req, res, 'twitch', state.r);
    } catch {
      return null;
    }
    return state;
  }

  /** Steps 3–5: seed once, Cancel, code present, account re-check. */
  private async preExchangeRefusal(
    state: TwitchLinkState,
    q: TwitchLinkQuery,
  ): Promise<Refusal | null> {
    if (!(await this.consumeSeedOnce(state.n))) return expired('replay');
    if (q.error !== undefined) {
      return { message: TWITCH_LINK_CANCELLED_MESSAGE, reason: 'denied' };
    }
    if (typeof q.code !== 'string' || !q.code) return expired('state');
    return this.accountRefusal(state.uid);
  }

  /** Redis `SET twitch-link-state:<n> 1 EX 600 NX`; false = already spent. */
  private async consumeSeedOnce(n: string): Promise<boolean> {
    const key = `${TWITCH_LINK_SEED_PREFIX}${n}`;
    const set = await this.redis.set(
      key,
      '1',
      'EX',
      TWITCH_LINK_STATE_TTL_SECONDS,
      'NX',
    );
    return set === 'OK';
  }

  /** Banned / kicked / deactivated since start → refused; gone → expired. */
  private async accountRefusal(uid: number): Promise<Refusal | null> {
    const [user] = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, uid))
      .limit(1);
    if (!user) return expired('gone');
    return (await signinRefusalFor(this.db, user)) ? expired('account') : null;
  }

  /**
   * Steps 7–10 through the HTTP seam. An exchange failure is logged by
   * status only; a validate failure is the refusal's `reason=validate`.
   */
  private async identify(
    creds: TwitchAppCredentials,
    code: string,
  ): Promise<TwitchIdentity | Refusal> {
    try {
      return await verifyTwitchCode(creds, code, await this.redirectUri());
    } catch (err) {
      if (err instanceof TwitchHttpError && err.step === 'validate') {
        return failed('validate');
      }
      const status = err instanceof TwitchHttpError ? err.status : 'error';
      this.logger.warn(`twitch-link exchange failed status=${status}`);
      return failed('exchange');
    }
  }

  /**
   * Step 11. A DB error never escapes (no 500) and is never logged or
   * attached anywhere: a drizzle error's message carries the query params,
   * i.e. the Twitch login and id. Only the refusal reason is logged.
   */
  private async write(
    uid: number,
    identity: TwitchIdentity,
  ): Promise<Refusal | null> {
    try {
      const written = await verifyTwitchLink(this.db, uid, identity);
      if (written === 'ok') return null;
      return { message: TWITCH_LINK_TAKEN_MESSAGE, reason: 'conflict' };
    } catch (err) {
      return isForeignKeyViolation(err) ? expired('gone') : failed('write');
    }
  }

  private refuse(base: string, refusal: Refusal): string {
    this.logger.log(`twitch-link refused reason=${refusal.reason}`);
    return twitchLinkResultUrl(base, refusal.message);
  }
}

function expired(reason: string): Refusal {
  return { message: LINK_REQUEST_EXPIRED_MESSAGE, reason };
}

function failed(reason: string): Refusal {
  return { message: TWITCH_LINK_FAILED_MESSAGE, reason };
}
