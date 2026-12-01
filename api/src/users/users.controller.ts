/**
 * Controller for public user endpoints (ROK-181).
 * /users/me/* routes are in users-me.controller.ts.
 * Admin-only management endpoints are in users-management.controller.ts.
 */
import {
  Controller,
  Get,
  Param,
  Query,
  ParseIntPipe,
  NotFoundException,
  BadRequestException,
  UnauthorizedException,
  UseGuards,
  Request,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { buildUserProfile } from './user-profile.helpers';
import { CharactersService } from '../characters/characters.service';
import { EventsService } from '../events/events.service';
import type {
  PlayersListResponseDto,
  PublicPlayersListResponseDto,
  RecentPlayersResponseDto,
  PublicRecentPlayersResponseDto,
  UserProfileResponse,
  PublicUserProfileResponseDto,
  UserEventSignupsResponseDto,
  EventResponseDto,
  PublicEventResponseDto,
  UserActivityResponseDto,
  UserHeartedGamesResponseDto,
  SteamLibraryResponseDto,
  SteamWishlistResponseDto,
} from '@raid-ledger/contract';
import { ActivityPeriodSchema } from '@raid-ledger/contract';
import { AuthGuard } from '@nestjs/passport';
import { OptionalJwtGuard } from '../auth/optional-jwt.guard';
import type { AuthenticatedRequest } from '../auth/types';
import { redactHeartedPlaytime } from './users-activity-privacy.helpers';
import type { ShowActivityViewer } from './show-activity-sql.helpers';
import {
  usesSteamActivityFilter,
  type GameInterestFilters,
} from './users-steam-filter-privacy.helpers';
import {
  isMemberViewer,
  projectEventForViewer,
} from '../events/roster-public-projection.helpers';
import {
  projectPlayersList,
  projectRecentPlayers,
  projectUserProfile,
} from '../common/public-identity-projection.helpers';
import {
  parsePagination,
  parsePlaytimeMin,
  parsePlayHistory,
  resolveSources,
  buildPaginatedMeta,
} from './users-controller.helpers';

type RequestWithMaybeUser = {
  user?: { id: number; role?: string; deactivatedAt?: Date | null } | null;
};
/**
 * ROK-2332: a game filter that reads Steam data needs a signed-in member
 * (401 otherwise); the returned viewer drives the show_activity filter.
 */
function steamFilterViewer(
  req: RequestWithMaybeUser,
  gameId: number | undefined,
  filters: GameInterestFilters,
): ShowActivityViewer | undefined {
  if (gameId === undefined || !usesSteamActivityFilter(filters)) {
    return undefined;
  }
  const user = req.user;
  if (!user || !isMemberViewer(user)) throw new UnauthorizedException();
  return { id: user.id, role: user.role };
}
type PublicUserEventSignupsDto = Omit<UserEventSignupsResponseDto, 'data'> & {
  data: Array<EventResponseDto | PublicEventResponseDto>;
};

/** Controller for public user endpoints. */
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly charactersService: CharactersService,
    private readonly eventsService: EventsService,
  ) {}

  /**
   * Verify target user is visible to the requester (ROK-1260).
   * Throws 404 when target is deactivated AND requester is not admin.
   */
  private async assertUserVisible(
    targetUserId: number,
    req?: RequestWithMaybeUser,
  ): Promise<NonNullable<Awaited<ReturnType<UsersService['findById']>>>> {
    const user = await this.usersService.findById(targetUserId);
    if (!user) throw new NotFoundException('User not found');
    if (user.deactivatedAt != null && req?.user?.role !== 'admin') {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  /**
   * List all registered players (paginated, with optional search and filters).
   * Anonymous/deactivated viewers get the public identity shape (ROK-1734).
   */
  @Get()
  @UseGuards(OptionalJwtGuard)
  async listPlayers(
    @Request() req: RequestWithMaybeUser,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
    @Query('search') search?: string,
    @Query('gameId') gameIdStr?: string,
    @Query('source') source?: string,
    @Query('sources') sourcesStr?: string,
    @Query('role') role?: string,
    @Query('playtimeMin') playtimeMinStr?: string,
    @Query('playHistory') playHistoryStr?: string,
  ): Promise<PlayersListResponseDto | PublicPlayersListResponseDto> {
    const { page, limit } = parsePagination(pageStr, limitStr);
    const gameId = gameIdStr ? parseInt(gameIdStr, 10) || undefined : undefined;
    const filters: GameInterestFilters = {
      sources: resolveSources(source, sourcesStr),
      playtimeMin: parsePlaytimeMin(playtimeMinStr),
      playHistory: parsePlayHistory(playHistoryStr),
    };
    const result = await this.usersService.findAll(
      page,
      limit,
      search || undefined,
      gameId,
      filters.sources,
      filters.playtimeMin,
      filters.playHistory,
      role || undefined,
      steamFilterViewer(req, gameId, filters),
    );
    const meta = buildPaginatedMeta(result.total, page, limit);
    return projectPlayersList(
      { data: result.data, meta },
      isMemberViewer(req.user),
    );
  }

  /** List recently joined players (last 30 days, max 10) (ROK-298, ROK-1734). */
  @Get('recent')
  @UseGuards(OptionalJwtGuard)
  async listRecentPlayers(
    @Request() req: RequestWithMaybeUser,
  ): Promise<RecentPlayersResponseDto | PublicRecentPlayersResponseDto> {
    const rows = await this.usersService.findRecent();
    const payload: RecentPlayersResponseDto = {
      data: rows.map((u) => ({
        id: u.id,
        username: u.username,
        avatar: u.avatar,
        discordId: u.discordId,
        customAvatarUrl: u.customAvatarUrl,
        createdAt: u.createdAt.toISOString(),
      })),
    };
    return projectRecentPlayers(payload, isMemberViewer(req.user));
  }

  /** Get a user's public profile by ID. */
  @Get(':id/profile')
  @UseGuards(OptionalJwtGuard)
  async getProfile(
    @Param('id', ParseIntPipe) id: number,
    @Request() req?: RequestWithMaybeUser,
  ): Promise<UserProfileResponse | PublicUserProfileResponseDto> {
    const user = await this.assertUserVisible(id, req);
    const charactersResult = await this.charactersService.findAllForUser(id);
    const profile = buildUserProfile(user, charactersResult.data);
    return projectUserProfile(profile, isMemberViewer(req?.user));
  }

  /** Get a user's characters, optionally filtered by game (ROK-461). */
  @Get(':id/characters')
  @UseGuards(OptionalJwtGuard)
  async getUserCharacters(
    @Param('id', ParseIntPipe) id: number,
    @Query('gameId') gameId?: string,
    @Request() req?: RequestWithMaybeUser,
  ): Promise<{ data: import('@raid-ledger/contract').CharacterDto[] }> {
    await this.assertUserVisible(id, req);
    const parsedGameId = gameId ? parseInt(gameId, 10) : undefined;
    const result = await this.charactersService.findAllForUser(
      id,
      parsedGameId || undefined,
    );
    return { data: result.data };
  }

  /**
   * Get games a user has hearted (ROK-282, ROK-754: paginated + steam
   * filtered). ROK-2332: sign-in only; Steam playtime is nulled when the
   * target opted out of `show_activity` (owner and admins still see it).
   */
  @Get(':id/hearted-games')
  @UseGuards(AuthGuard('jwt'))
  async getHeartedGames(
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthenticatedRequest,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
  ): Promise<UserHeartedGamesResponseDto> {
    await this.assertUserVisible(id, req);
    const { page, limit } = parsePagination(pageStr, limitStr);
    const [result, hidden] = await Promise.all([
      this.usersService.getHeartedGames(id, page, limit),
      this.usersService.isActivityHiddenFrom(id, req.user),
    ]);
    return {
      data: hidden ? redactHeartedPlaytime(result.data) : result.data,
      meta: buildPaginatedMeta(result.total, page, limit),
    };
  }

  /**
   * Get a user's Steam library (ROK-754). ROK-2332: sign-in only; empty when
   * the target opted out of `show_activity` (owner and admins still see it).
   */
  @Get(':id/steam-library')
  @UseGuards(AuthGuard('jwt'))
  async getSteamLibrary(
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthenticatedRequest,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
  ): Promise<SteamLibraryResponseDto> {
    await this.assertUserVisible(id, req);
    const { page, limit } = parsePagination(pageStr, limitStr);
    if (await this.usersService.isActivityHiddenFrom(id, req.user)) {
      return { data: [], meta: buildPaginatedMeta(0, page, limit) };
    }
    const result = await this.usersService.getSteamLibrary(id, page, limit);
    return {
      data: result.data,
      meta: buildPaginatedMeta(result.total, page, limit),
    };
  }

  /**
   * Get a user's Steam wishlist (ROK-418). ROK-2332: sign-in only; empty when
   * the target opted out of `show_activity` (owner and admins still see it).
   */
  @Get(':id/steam-wishlist')
  @UseGuards(AuthGuard('jwt'))
  async getSteamWishlist(
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthenticatedRequest,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
  ): Promise<SteamWishlistResponseDto> {
    await this.assertUserVisible(id, req);
    const { page, limit } = parsePagination(pageStr, limitStr);
    if (await this.usersService.isActivityHiddenFrom(id, req.user)) {
      return { data: [], meta: buildPaginatedMeta(0, page, limit) };
    }
    const result = await this.usersService.getSteamWishlist(id, page, limit);
    return {
      data: result.data,
      meta: buildPaginatedMeta(result.total, page, limit),
    };
  }

  /** Get a user's game activity (ROK-443). */
  @Get(':id/activity')
  @UseGuards(OptionalJwtGuard)
  async getUserActivity(
    @Param('id', ParseIntPipe) id: number,
    @Query('period') periodParam?: string,
    @Request() req?: RequestWithMaybeUser,
  ): Promise<UserActivityResponseDto> {
    const period = ActivityPeriodSchema.safeParse(periodParam ?? 'week');
    if (!period.success)
      throw new BadRequestException(
        'Invalid period. Must be week, month, or all.',
      );
    await this.assertUserVisible(id, req);
    const data = await this.usersService.getUserActivity(
      id,
      period.data,
      req?.user?.id,
    );
    return { data, period: period.data };
  }

  /** Get upcoming events a user has signed up for (ROK-299). */
  @Get(':id/events/signups')
  @UseGuards(OptionalJwtGuard)
  async getUserEventSignups(
    @Param('id', ParseIntPipe) id: number,
    @Request() req?: RequestWithMaybeUser,
  ): Promise<UserEventSignupsResponseDto | PublicUserEventSignupsDto> {
    await this.assertUserVisible(id, req);
    const res = await this.eventsService.findUpcomingByUser(id);
    // ROK-1629: anonymous / deactivated viewers get the public creator shape.
    if (isMemberViewer(req?.user)) return res;
    return {
      ...res,
      data: res.data.map((e) => projectEventForViewer(e, false)),
    };
  }
}
