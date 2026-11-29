/**
 * ROK-2380 (#42): the roster fetchers select only the user and character
 * columns the roster DTO builders read, instead of whole rows. A character
 * row carries the full Armory equipment/talents/quests JSONB, which the
 * event detail page never shows.
 */
import * as schema from '../drizzle/schema';

/** The user columns `buildRosterIdentity` / `buildSignupResponseDto` read. */
export const rosterUserColumns = {
  id: schema.users.id,
  discordId: schema.users.discordId,
  username: schema.users.username,
  avatar: schema.users.avatar,
  customAvatarUrl: schema.users.customAvatarUrl,
};

/** The character columns `buildCharacterDto` / `buildRosterCharacter` read. */
export const rosterCharacterColumns = {
  id: schema.characters.id,
  name: schema.characters.name,
  class: schema.characters.class,
  spec: schema.characters.spec,
  role: schema.characters.role,
  roleOverride: schema.characters.roleOverride,
  isMain: schema.characters.isMain,
  itemLevel: schema.characters.itemLevel,
  level: schema.characters.level,
  avatarUrl: schema.characters.avatarUrl,
  race: schema.characters.race,
  faction: schema.characters.faction,
  professions: schema.characters.professions,
  armoryProfessions: schema.characters.armoryProfessions,
  gameId: schema.characters.gameId,
  gameVariant: schema.characters.gameVariant,
  ruleset: schema.characters.ruleset,
};

type UserRow = typeof schema.users.$inferSelect;
type CharacterRow = typeof schema.characters.$inferSelect;

/** A user row narrowed to `rosterUserColumns`; a full row also satisfies it. */
export type RosterUserRow = Pick<UserRow, keyof typeof rosterUserColumns>;

/** A character row narrowed to `rosterCharacterColumns`. */
export type RosterCharacterRow = Pick<
  CharacterRow,
  keyof typeof rosterCharacterColumns
>;
