import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import {
  StreamPlatformSchema,
  TWITCH_LINK_LOCKED_MESSAGE,
  UpsertStreamLinkSchema,
  normalizeStreamHandle,
  type StreamLinkDto,
  type StreamLinksResponse,
  type StreamPlatform,
} from '@raid-ledger/contract';
import { IMPERSONATION_SIGNIN_METHODS_MESSAGE } from '../../../auth/impersonation-guard.helpers';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import {
  asPlatform,
  sortByPlatform,
  toStreamLinkDto,
  upsertConflictSet,
  upsertConflictWhere,
  type StreamLinkRow,
} from './stream-links.helpers';
import { clearTwitchVerification } from './twitch-verification.helpers';

const { userStreamLinks } = schema;

/** The `:platform` path param, or a 400. */
export function parsePlatform(value: string): StreamPlatform {
  const parsed = StreamPlatformSchema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException('Platform must be twitch, youtube or kick');
  }
  return parsed.data;
}

/** The canonical handle from a PUT body, or a 400 with the field message. */
export function parseHandle(platform: StreamPlatform, body: unknown): string {
  const parsed = UpsertStreamLinkSchema.safeParse(body);
  const input = parsed.success ? parsed.data.handle : '';
  const result = normalizeStreamHandle(platform, input);
  if (!result.ok) throw new BadRequestException(result.message);
  return result.handle;
}

/**
 * Stream links CRUD (ROK-2410). Not gated by the plugin's active state:
 * players keep editing and removing their links while it is off (spec L3).
 */
@Injectable()
export class StreamLinksService {
  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
  ) {}

  /** A user's links, ordered twitch, youtube, kick. */
  async list(userId: number): Promise<StreamLinksResponse> {
    const rows = await this.db
      .select({
        platform: userStreamLinks.platform,
        handle: userStreamLinks.handle,
        verifiedAt: userStreamLinks.verifiedAt,
        announceOptIn: userStreamLinks.announceOptIn,
      })
      .from(userStreamLinks)
      .where(eq(userStreamLinks.userId, userId));
    const typed = rows.flatMap((r): StreamLinkRow[] => {
      const platform = asPlatform(r.platform);
      return platform === null ? [] : [{ ...r, platform }];
    });
    return { data: sortByPlatform(typed).map(toStreamLinkDto) };
  }

  /**
   * Insert or update the user's row for `platform` (one row per platform).
   * One statement: a verified Twitch row with a different handle is left
   * untouched by the conflict `WHERE`, returns no row, and becomes a 409.
   */
  async upsert(
    userId: number,
    platform: StreamPlatform,
    handle: string,
  ): Promise<StreamLinkDto> {
    const [row] = await this.db
      .insert(userStreamLinks)
      .values({ userId, platform, handle })
      .onConflictDoUpdate({
        target: [userStreamLinks.userId, userStreamLinks.platform],
        set: upsertConflictSet(),
        setWhere: upsertConflictWhere(),
      })
      .returning();
    if (row === undefined) {
      if (platform === 'twitch') {
        throw new ConflictException(TWITCH_LINK_LOCKED_MESSAGE);
      }
      throw new Error('Stream link upsert returned no row');
    }
    return toStreamLinkDto({ ...row, platform });
  }

  /** Remove the user's row for `platform`; a missing row is not an error. */
  async remove(userId: number, platform: StreamPlatform): Promise<void> {
    await this.db
      .delete(userStreamLinks)
      .where(
        and(
          eq(userStreamLinks.userId, userId),
          eq(userStreamLinks.platform, platform),
        ),
      );
  }

  /**
   * `remove` for an impersonation session (ROK-2411): a verified Twitch row is
   * a sign-in-adjacent identity and stays. One delete limited to unverified
   * rows (no read-then-write race); when it removed nothing and a verified
   * row exists → 403. Other platforms and an unverified row behave as `remove`.
   */
  async removeWhileImpersonating(
    userId: number,
    platform: StreamPlatform,
  ): Promise<void> {
    if (platform !== 'twitch') return this.remove(userId, platform);
    const ownTwitch = and(
      eq(userStreamLinks.userId, userId),
      eq(userStreamLinks.platform, 'twitch'),
    );
    const deleted = await this.db
      .delete(userStreamLinks)
      .where(and(ownTwitch, isNull(userStreamLinks.verifiedAt)))
      .returning({ id: userStreamLinks.id });
    if (deleted.length > 0) return;
    const [verified] = await this.db
      .select({ id: userStreamLinks.id })
      .from(userStreamLinks)
      .where(and(ownTwitch, isNotNull(userStreamLinks.verifiedAt)))
      .limit(1);
    if (verified) {
      throw new ForbiddenException(IMPERSONATION_SIGNIN_METHODS_MESSAGE);
    }
  }

  /** Unlink the verified Twitch account, keeping the handle (ROK-2411 D5). */
  async unverifyTwitch(userId: number): Promise<void> {
    await clearTwitchVerification(this.db, userId);
  }
}
