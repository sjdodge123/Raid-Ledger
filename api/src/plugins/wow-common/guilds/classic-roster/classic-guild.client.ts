/**
 * ROK-2266 — Nest-facing Classic guild client: Battle.net token → realmed
 * roster / summary fetch. Lives beside the Classic module so the shared
 * `BlizzardService` (at its line cap) and every Forever file stay untouched.
 */
import { Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../../../../settings/settings.service';
import { BlizzardAuthService } from '../../blizzard-auth.service';
import type { DelayFn } from './classic-guild.backoff';
import {
  fetchClassicGuildRoster,
  fetchClassicGuildSummary,
  type ClassicFetchOutcome,
  type ClassicGuildRoster,
  type ClassicGuildSummary,
  type ClassicGuildTarget,
} from './classic-guild.fetch';

@Injectable()
export class BlizzardClassicGuildClient {
  private readonly logger = new Logger(BlizzardClassicGuildClient.name);

  constructor(
    private readonly auth: BlizzardAuthService,
    private readonly settings: SettingsService,
  ) {}

  /** True when Battle.net API keys are configured (D7: the cron checks once). */
  async isConfigured(): Promise<boolean> {
    return (await this.settings.getBlizzardConfig()) !== null;
  }

  /**
   * Fetch a realmed Classic roster.
   * @throws BlizzardNotConfiguredError when no keys are configured (→ 503).
   */
  async fetchRoster(
    target: ClassicGuildTarget,
    delay?: DelayFn,
  ): Promise<ClassicFetchOutcome<ClassicGuildRoster>> {
    const token = await this.auth.getAccessToken(target.region);
    return fetchClassicGuildRoster(target, token, this.options(delay));
  }

  /**
   * Fetch a realmed Classic guild summary.
   * @throws BlizzardNotConfiguredError when no keys are configured (→ 503).
   */
  async fetchSummary(
    target: ClassicGuildTarget,
    delay?: DelayFn,
  ): Promise<ClassicFetchOutcome<ClassicGuildSummary>> {
    const token = await this.auth.getAccessToken(target.region);
    return fetchClassicGuildSummary(target, token, this.options(delay));
  }

  private options(delay: DelayFn | undefined) {
    return delay === undefined
      ? { logger: this.logger }
      : { logger: this.logger, delay };
  }
}
