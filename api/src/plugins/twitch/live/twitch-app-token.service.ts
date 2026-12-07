import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { fetchTwitchToken } from '../../../igdb/igdb-api.helpers';
import { SettingsService } from '../../../settings/settings.service';
import { SETTINGS_EVENTS } from '../../../settings/settings.types';
import type { IgdbConfig } from '../../../settings/settings.types';

/** What a Helix request needs: the app's client id and its bearer token. */
export interface TwitchAppAuth {
  clientId: string;
  token: string;
}

/**
 * ROK-2410 — the Twitch app access token for Helix, minted from the same
 * client id/secret as IGDB (DB config first, then the env pair). Cached in
 * memory until expiry, minted single-flight, dropped on `IGDB_UPDATED`.
 */
@Injectable()
export class TwitchAppTokenService {
  private cached: { auth: TwitchAppAuth; expiry: Date } | null = null;
  private inflight: Promise<TwitchAppAuth> | null = null;
  /** Bumped on every invalidation so a mint already in flight is not cached. */
  private generation = 0;

  constructor(
    private readonly settings: SettingsService,
    private readonly config: ConfigService,
  ) {}

  /** DB config preferred over env; null when neither is complete. */
  async resolveCredentials(): Promise<IgdbConfig | null> {
    const dbConfig = await this.settings.getIgdbConfig();
    if (dbConfig) return dbConfig;
    const clientId = this.config.get<string>('IGDB_CLIENT_ID');
    const clientSecret = this.config.get<string>('IGDB_CLIENT_SECRET');
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret };
  }

  /** "Are Twitch credentials configured?" — the poll's and the live route's gate. */
  async hasCredentials(): Promise<boolean> {
    return (await this.resolveCredentials()) !== null;
  }

  /** Cached auth, or a fresh mint shared by concurrent callers. Throws without credentials. */
  async getAuth(): Promise<TwitchAppAuth> {
    if (this.cached && new Date() < this.cached.expiry) return this.cached.auth;
    if (this.inflight) return this.inflight;
    const promise = this.mint(this.generation);
    this.inflight = promise;
    try {
      return await promise;
    } finally {
      if (this.inflight === promise) this.inflight = null;
    }
  }

  /** Forget the token (Helix 401, or the credentials changed). */
  invalidate(): void {
    this.generation += 1;
    this.cached = null;
    this.inflight = null;
  }

  @OnEvent(SETTINGS_EVENTS.IGDB_UPDATED)
  handleCredentialsUpdated(): void {
    // A token drop only, so a re-activation does not use stale credentials.
    // plugin-scope: cleanup
    this.invalidate();
  }

  private async mint(generation: number): Promise<TwitchAppAuth> {
    const creds = await this.resolveCredentials();
    if (!creds) throw new Error('Twitch credentials not configured');
    const { token, expiry } = await fetchTwitchToken(
      creds.clientId,
      creds.clientSecret,
    );
    const auth = { clientId: creds.clientId, token };
    if (generation === this.generation) this.cached = { auth, expiry };
    return auth;
  }
}
