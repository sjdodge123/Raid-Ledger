import {
  pgTable,
  serial,
  integer,
  varchar,
  timestamp,
  boolean,
  unique,
  uniqueIndex,
  index,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users';

/**
 * User stream links (ROK-2410) — a player's channel on Twitch, YouTube or
 * Kick, shown on their profile. Owned by the `twitch` plugin, but links are
 * kept (and editable) while the plugin is off. One row per user + platform;
 * `handle` is the canonical form from `normalizeStreamHandle` and is NOT
 * unique (anyone may type any channel until ROK-2411 verifies it).
 *
 * `twitchUserId` + `verifiedAt` are set only by ROK-2411's verification;
 * `announceOptIn` is written only by ROK-2412. Live status lives in Redis,
 * never here (no stream title, viewer count or thumbnail in Postgres).
 */
export const userStreamLinks = pgTable(
  'user_stream_links',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    platform: varchar('platform', { length: 16 }).notNull(),
    handle: varchar('handle', { length: 100 }).notNull(),
    twitchUserId: varchar('twitch_user_id', { length: 32 }),
    verifiedAt: timestamp('verified_at'),
    announceOptIn: boolean('announce_opt_in').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    // Leads on user_id, so it also covers the users FK.
    unique('user_stream_links_user_platform_uq').on(t.userId, t.platform),
    uniqueIndex('user_stream_links_twitch_user_id_uq')
      .on(t.twitchUserId)
      .where(sql`${t.twitchUserId} IS NOT NULL`),
    // The live poll loads every Twitch row.
    index('user_stream_links_platform_idx').on(t.platform),
    check(
      'user_stream_links_platform_check',
      sql`${t.platform} IN ('twitch', 'youtube', 'kick')`,
    ),
  ],
);
