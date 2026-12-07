import { NotFoundException } from '@nestjs/common';
import type { UsersService } from './users.service';

/** The user row `UsersService.findById` returns, known to exist. */
export type VisibleUser = NonNullable<
  Awaited<ReturnType<UsersService['findById']>>
>;

/**
 * Who may see another user's profile data (ROK-1260): the user must exist,
 * and a deactivated user is visible to admins only. Anything else is a 404
 * (never a 403, so a hidden user is indistinguishable from a missing one).
 * Shared by `GET /users/:id/profile` and every per-user read that follows the
 * same rule (ROK-2410 stream links).
 */
export async function findVisibleUserOr404(
  users: Pick<UsersService, 'findById'>,
  targetUserId: number,
  viewer?: { role?: string } | null,
): Promise<VisibleUser> {
  const user = await users.findById(targetUserId);
  if (!user) throw new NotFoundException('User not found');
  if (user.deactivatedAt != null && viewer?.role !== 'admin') {
    throw new NotFoundException('User not found');
  }
  return user;
}
