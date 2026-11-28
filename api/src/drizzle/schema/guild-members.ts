import {
  pgTable,
  serial,
  integer,
  bigint,
  boolean,
  varchar,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { guilds } from './guilds';
import { users } from './users';

/**
 * ROK-1724 (built for ROK-1170): guild roster rows — plugin-owned.
 *
 * There is deliberately NO officer-note column, ever (operator data rule
 * 2026-10-04). `public_note` is only set when the player opted in addon-side.
 * No claimed-character column either: the RL link is derived by joining
 * `guid` to `characters.addon_guid`, so nothing is auto-claimed.
 */
export const guildMembers = pgTable(
  'guild_members',
  {
    id: serial('id').primaryKey(),
    guildId: integer('guild_id')
      .references(() => guilds.id, { onDelete: 'cascade' })
      .notNull(),
    /** In-game GUID (addon source); null for Blizzard-only rows. */
    guid: varchar('guid', { length: 32 }),
    blizzardCharacterId: bigint('blizzard_character_id', { mode: 'number' }),
    /**
     * ROK-2266: the character's realm slug from a Classic Blizzard roster
     * (connected realms put sibling-realm members in one roster). NULL on
     * Forever and addon rows — never backfilled.
     */
    realmSlug: varchar('realm_slug', { length: 100 }),
    characterName: varchar('character_name', { length: 100 }).notNull(),
    level: integer('level'),
    class: varchar('class', { length: 50 }),
    rankIndex: integer('rank_index'),
    rankName: varchar('rank_name', { length: 64 }),
    publicNote: varchar('public_note', { length: 256 }),
    /** addon_import | blizzard */
    source: varchar('source', { length: 20 }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    /**
     * ROK-2225: the instant of the last LedgerLink import that listed this
     * row. Only imports stamp it (the Blizzard sync never does), so the
     * import's churn baseline is its own previous snapshot. NULL = never.
     */
    ledgerlinkSeenAt: timestamp('ledgerlink_seen_at', { withTimezone: true }),
    /**
     * ROK-2225: the instant of the last Blizzard roster sync that listed this
     * row. Only the sync stamps it (imports never do), so the sync's churn
     * baseline is its own previous roster. NULL = never listed.
     */
    blizzardSeenAt: timestamp('blizzard_seen_at', { withTimezone: true }),
    /**
     * ROK-1916 D1/D3: the export's wire presence, stored verbatim. NULL =
     * never reported (rows before ROK-1916, Blizzard rows) — no default.
     */
    onlineAtExport: boolean('online_at_export'),
    /** Days offline at export (wire `lastOnlineDays`); NULL when absent. */
    lastOnlineDays: integer('last_online_days'),
    capturedByUserId: integer('captured_by_user_id').references(
      () => users.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    /** One row per in-game character per guild. */
    uniqueIndex('idx_guild_members_guild_guid')
      .on(table.guildId, table.guid)
      .where(sql`${table.guid} IS NOT NULL`),
    // ROK-1157: FK backing indexes — the partial unique above does not count.
    index('idx_guild_members_guild_id').on(table.guildId),
    index('idx_guild_members_captured_by_user_id').on(table.capturedByUserId),
    /**
     * ROK-2115: the Blizzard-id link arm (non-unique; Ruling 4). An expression
     * index on `blizzard_character_id::text` because the arm-B predicate casts
     * this column (`c.external_id = gm.blizzard_character_id::text`). The
     * expression leads so unscoped character→row reads (no guild id) can probe it.
     */
    index('idx_guild_members_guild_blizzard_id')
      .on(sql`(${table.blizzardCharacterId}::text)`, table.guildId)
      .where(sql`${table.blizzardCharacterId} IS NOT NULL`),
    /**
     * ROK-2266: the Classic matcher's (realm, name) arm. Partial, so Forever
     * and addon rows (realm NULL) are not in it.
     */
    index('idx_guild_members_guild_realm_name')
      .on(
        table.guildId,
        table.realmSlug,
        sql`lower(${table.characterName})`,
      )
      .where(sql`${table.realmSlug} IS NOT NULL`),
  ],
);

export type GuildMemberInsert = typeof guildMembers.$inferInsert;
export type GuildMemberSelect = typeof guildMembers.$inferSelect;
