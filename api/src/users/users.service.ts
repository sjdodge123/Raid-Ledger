import {
  Inject,
  Injectable,
  ConflictException,
  Logger,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { eq, sql, ilike, and, ne, inArray } from 'drizzle-orm';
import type { UserRole, ActivityPeriod } from '@raid-ledger/contract';
import {
  findAllByGame,
  findAllUsers,
  findAllWithRolesQuery,
  fetchGameActivity,
  fetchHeartedGames,
  findAdminUser,
  countAllUsers,
} from './users-query.helpers';
import { escapeLikePattern } from '../common/search.util';
import { linkDiscordFields } from './users-link-discord.helpers';
import { deleteUserTransaction } from './users-delete.helpers';
import { fetchSteamLibrary } from './users-steam-query.helpers';
import {
  clearSteamIdReturningPrevious,
  setSteamIdReturningPrevious,
} from './users-steam-link.helpers';
import { fetchSteamWishlist } from '../steam/steam-wishlist.helpers';
import * as privacy from './users-activity-privacy.helpers';
import { invalidateAuthUser } from '../auth/auth-user-cache';
import {
  bumpTokenVersion,
  NEXT_TOKEN_VERSION,
} from '../auth/token-version.helpers';
import { reactivateUserById } from './users-reactivate.helpers';
import { findRecentUsers } from './users-recent.helpers';
import { defined } from '../common/defined.helpers';

export const RECENT_MEMBER_DAYS = 30;
export const RECENT_MEMBER_LIMIT = 10;
export const USER_COUNT_CACHE_TTL_MS = 5 * 60_000;

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);
  private cachedUserCount: number | null = null;
  private userCountCachedAt = 0;

  constructor(
    @Inject(DrizzleAsyncProvider) private db: PostgresJsDatabase<typeof schema>,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  async findByDiscordId(discordId: string) {
    return this.db.query.users.findFirst({
      where: eq(schema.users.discordId, discordId),
    });
  }

  async createOrUpdate(profile: {
    discordId: string;
    username: string;
    avatar?: string | null;
  }) {
    const existing = await this.findByDiscordId(profile.discordId);
    if (existing) {
      const [updated] = await this.db
        .update(schema.users)
        .set({
          username: profile.username,
          avatar: profile.avatar ?? null,
          updatedAt: new Date(),
        })
        .where(eq(schema.users.discordId, profile.discordId))
        .returning();
      return defined(updated, 'updated discord user row');
    }
    const [created] = await this.db
      .insert(schema.users)
      .values({
        discordId: profile.discordId,
        username: profile.username,
        avatar: profile.avatar ?? null,
      })
      .returning();
    this.invalidateCountCache();
    return defined(created, 'created discord user row');
  }

  async findById(id: number) {
    return this.db.query.users.findFirst({ where: eq(schema.users.id, id) });
  }

  async findByIds(ids: number[]) {
    if (ids.length === 0) return [];
    return this.db.query.users.findMany({
      where: inArray(schema.users.id, ids),
    });
  }

  /** ROK-1823: the role and the token-version bump land in ONE UPDATE. */
  async setRole(userId: number, role: UserRole) {
    const [updated] = await this.db
      .update(schema.users)
      .set({ role, updatedAt: new Date(), tokenVersion: NEXT_TOKEN_VERSION })
      .where(eq(schema.users.id, userId))
      .returning();
    invalidateAuthUser(userId);
    return defined(updated, `role-updated user ${userId}`);
  }

  /** List all users with role information for admin management panel. */
  async findAllWithRoles(page: number, limit: number, search?: string) {
    return findAllWithRolesQuery(this.db, page, limit, search);
  }

  /** Link a Discord account to an existing user. */
  async linkDiscord(
    userId: number,
    discordId: string,
    username: string,
    avatar: string | null = null,
  ) {
    const existingWithDiscord = await this.findByDiscordId(discordId);
    if (existingWithDiscord && existingWithDiscord.id !== userId) {
      throw new ConflictException(
        'This Discord account is already linked to another user',
      );
    }
    const [updated] = await this.db
      .update(schema.users)
      .set(linkDiscordFields(discordId, username, avatar))
      .where(eq(schema.users.id, userId))
      .returning();
    invalidateAuthUser(userId);
    return updated;
  }

  /** Unlink Discord from a user account. Preserves ID as 'unlinked:<id>'. */
  async unlinkDiscord(userId: number) {
    const user = await this.findById(userId);
    if (!user || !user.discordId || user.discordId.startsWith('local:'))
      return user;
    const [updated] = await this.db
      .update(schema.users)
      .set({
        discordId: `unlinked:${user.discordId}`,
        avatar: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.users.id, userId))
      .returning();
    invalidateAuthUser(userId);
    return updated;
  }

  /** Find a user by Discord ID, including previously unlinked accounts. */
  async findByDiscordIdIncludingUnlinked(discordId: string) {
    const exact = await this.findByDiscordId(discordId);
    if (exact) return exact;
    const unlinked = await this.db.query.users.findFirst({
      where: eq(schema.users.discordId, `unlinked:${discordId}`),
    });
    return unlinked ?? null;
  }

  /** Re-link a previously unlinked Discord account. */
  async relinkDiscord(userId: number, username: string, avatar: string | null) {
    const user = await this.findById(userId);
    if (!user?.discordId?.startsWith('unlinked:')) return user;
    const rawDiscordId = user.discordId.replace('unlinked:', '');
    const [updated] = await this.db
      .update(schema.users)
      .set({ discordId: rawDiscordId, username, avatar, updatedAt: new Date() })
      .where(eq(schema.users.id, userId))
      .returning();
    invalidateAuthUser(userId);
    return updated;
  }

  /** Find a user by Steam ID (ROK-417). */
  async findBySteamId(steamId: string) {
    const result = await this.db.query.users.findFirst({
      where: eq(schema.users.steamId, steamId),
    });
    return result ?? null;
  }

  /**
   * Link a Steam account to an existing user (ROK-417). Returns the SteamID
   * it replaced (null if none), read in the same statement (ROK-1835).
   */
  async linkSteam(userId: number, steamId: string): Promise<string | null> {
    const existing = await this.findBySteamId(steamId);
    if (existing && existing.id !== userId)
      throw new ConflictException(
        'This Steam account is already linked to another user',
      );
    return setSteamIdReturningPrevious(this.db, userId, steamId);
  }

  /**
   * Unlink Steam from a user account (ROK-417). Returns the SteamID that was
   * cleared — read and cleared in one statement (ROK-1835) — or null.
   */
  unlinkSteam(userId: number): Promise<string | null> {
    return clearSteamIdReturningPrevious(this.db, userId);
  }

  /** Count total users with 5-minute cache (ROK-175 AC-4, ROK-662). */
  async count(): Promise<number> {
    if (
      this.cachedUserCount !== null &&
      Date.now() - this.userCountCachedAt < USER_COUNT_CACHE_TTL_MS
    )
      return this.cachedUserCount;
    this.cachedUserCount = await countAllUsers(this.db);
    this.userCountCachedAt = Date.now();
    return this.cachedUserCount;
  }

  /** Invalidate cached user count. */
  invalidateCountCache(): void {
    this.cachedUserCount = null;
    this.userCountCachedAt = 0;
  }

  /** Paginated list of all users with optional search and filters (ROK-821). */
  async findAll(
    page: number,
    limit: number,
    search?: string,
    gameId?: number,
    sources?: string[],
    playtimeMin?: number,
    playHistory?: string,
    role?: string,
  ) {
    if (!gameId) return findAllUsers(this.db, page, limit, search, role);
    const filters = [sources, playtimeMin, playHistory, role] as const;
    return findAllByGame(this.db, page, limit, search, gameId, ...filters);
  }

  /** Find recently joined users (last 30 days, max 10) (ROK-298). */
  async findRecent() {
    return findRecentUsers(this.db, RECENT_MEMBER_DAYS, RECENT_MEMBER_LIMIT);
  }

  async setCustomAvatar(userId: number, url: string | null) {
    const [updated] = await this.db
      .update(schema.users)
      .set({ customAvatarUrl: url, updatedAt: new Date() })
      .where(eq(schema.users.id, userId))
      .returning();
    return updated;
  }

  /** Check if a display name is available (ROK-219). */
  async checkDisplayNameAvailability(
    displayName: string,
    excludeUserId?: number,
  ): Promise<boolean> {
    const pattern = escapeLikePattern(displayName);
    const conditions = excludeUserId
      ? and(
          ilike(schema.users.displayName, pattern),
          ne(schema.users.id, excludeUserId),
        )
      : ilike(schema.users.displayName, pattern);
    const [result] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(schema.users)
      .where(conditions);
    return Number(defined(result, 'display name count row').count) === 0;
  }

  /** Set a user's display name (ROK-219). */
  async setDisplayName(userId: number, displayName: string) {
    const [updated] = await this.db
      .update(schema.users)
      .set({ displayName, updatedAt: new Date() })
      .where(eq(schema.users.id, userId))
      .returning();
    return defined(updated, `renamed user ${userId}`);
  }

  /** Mark onboarding as completed (ROK-219). */
  async completeOnboarding(userId: number) {
    const now = new Date();
    const [updated] = await this.db
      .update(schema.users)
      .set({ onboardingCompletedAt: now, updatedAt: now })
      .where(eq(schema.users.id, userId))
      .returning();
    return defined(updated, `onboarded user ${userId}`);
  }

  /** Reset onboarding (ROK-219). */
  async resetOnboarding(userId: number) {
    const [updated] = await this.db
      .update(schema.users)
      .set({ onboardingCompletedAt: null, updatedAt: new Date() })
      .where(eq(schema.users.id, userId))
      .returning();
    return updated;
  }

  /** Fetch games a user has hearted, excluding Steam library entries (ROK-282, ROK-754). */
  async getHeartedGames(userId: number, page = 1, limit = 20) {
    return fetchHeartedGames(this.db, userId, page, limit);
  }

  /** Fetch a user's game activity (ROK-443). */
  async getUserActivity(
    userId: number,
    period: ActivityPeriod,
    requesterId?: number,
  ) {
    return fetchGameActivity(this.db, userId, period, requesterId);
  }

  /** Fetch a user's Steam library with pagination (ROK-754). */
  async getSteamLibrary(userId: number, page: number, limit: number) {
    return fetchSteamLibrary(this.db, userId, page, limit);
  }

  /** Fetch a user's Steam wishlist with pagination (ROK-418). */
  async getSteamWishlist(userId: number, page: number, limit: number) {
    return fetchSteamWishlist(this.db, userId, page, limit, schema);
  }

  /** ROK-2332: true when `viewer` must not see the target's activity data. */
  isActivityHiddenFrom(id: number, viewer: privacy.ActivityViewer) {
    return privacy.isActivityHiddenFromViewer(this.db, id, viewer);
  }

  /** Delete a user and cascade all related data (ROK-405). */
  async deleteUser(userId: number, reassignToUserId: number): Promise<void> {
    await bumpTokenVersion(this.db, userId); // ROK-1823 D7
    invalidateAuthUser(userId);
    // ROK-1353: refresh-token rows are removed by the FK ON DELETE CASCADE in
    // deleteUserTransaction; the orchestrated guild-leave path additionally
    // calls revokeAllForUser (see discord-notification-deactivate.helpers).
    await this.events?.emitAsync('user.deleting', { userId }); // ROK-1596 Q11
    await deleteUserTransaction(this.db, userId, reassignToUserId);
    this.invalidateCountCache();
    this.logger.log(
      `User ${userId} deleted. Events reassigned to user ${reassignToUserId}.`,
    );
  }

  /** Find the instance admin (first admin user by ID). */
  async findAdmin(): Promise<{ id: number } | undefined> {
    return findAdminUser(this.db);
  }

  /** Admin-triggered reactivation (ROK-1260 AC-9). Delegates to helper. */
  async reactivateUser(userId: number) {
    return reactivateUserById(this.db, userId, this.logger);
  }
}
