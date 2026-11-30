import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type {
  SimilarPlayersResponseDto,
  TasteProfileResponseDto,
} from '@raid-ledger/contract';
import type { AuthenticatedRequest } from '../auth/types';
import { TasteProfileService } from './taste-profile.service';
import { redactActivity } from './taste-profile-privacy.helpers';

const DEFAULT_SIMILAR_LIMIT = 10;
const MAX_SIMILAR_LIMIT = 50;

/**
 * Parse the similar-players `limit` query param: an integer clamped to
 * 1..50, falling back to 10 when absent or not a finite number (a NaN
 * here used to reach SQL `LIMIT` and 500).
 */
export function parseSimilarLimit(raw: string | undefined): number {
  if (!raw) return DEFAULT_SIMILAR_LIMIT;
  const parsed = Math.trunc(Number(raw));
  if (!Number.isFinite(parsed)) return DEFAULT_SIMILAR_LIMIT;
  return Math.max(1, Math.min(parsed, MAX_SIMILAR_LIMIT));
}

@Controller('users/:id')
@UseGuards(AuthGuard('jwt'))
export class TasteProfileController {
  constructor(private readonly service: TasteProfileService) {}

  @Get('taste-profile')
  async getTasteProfile(
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthenticatedRequest,
  ): Promise<TasteProfileResponseDto> {
    await this.assertUserVisible(id, req);
    const result = await this.service.getTasteProfile(id);
    if (!result) throw new NotFoundException('User not found');
    if (await this.isActivityHidden(id, req)) return redactActivity(result);
    return result;
  }

  @Get('similar-players')
  async getSimilarPlayers(
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthenticatedRequest,
    @Query('limit') limitRaw?: string,
  ): Promise<SimilarPlayersResponseDto> {
    await this.assertUserVisible(id, req);
    const similar = await this.service.findSimilarPlayers(
      id,
      parseSimilarLimit(limitRaw),
    );
    return { similar };
  }

  /**
   * ROK-2377 #35: a target who set `show_activity` to false has their
   * activity-derived fields redacted for every viewer except themselves and
   * admins.
   */
  private async isActivityHidden(
    targetUserId: number,
    req: AuthenticatedRequest,
  ): Promise<boolean> {
    if (req.user.role === 'admin' || req.user.id === targetUserId) return false;
    return this.service.hasOptedOutOfActivity(targetUserId);
  }

  /**
   * ROK-1260: a deactivated target 404s for non-admin viewers, mirroring
   * `UsersController.assertUserVisible`. Admins keep audit access.
   */
  private async assertUserVisible(
    targetUserId: number,
    req: AuthenticatedRequest,
  ): Promise<void> {
    if (req.user.role === 'admin') return;
    if (await this.service.isUserDeactivated(targetUserId)) {
      throw new NotFoundException('User not found');
    }
  }
}
