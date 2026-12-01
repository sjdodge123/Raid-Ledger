import { z } from "zod";

/**
 * ROK-2387 — the linked Discord account shown after a character name on a
 * hub (`Thrall (roknua)`): guild nickname → global display name → @username.
 * Additive + optional: present only for a signed-in hub member or staff,
 * omitted for visitors and for characters with no linked Discord owner.
 */
export const OwnerDiscordNameSchema = z.string().min(1).max(64);
export type OwnerDiscordName = z.infer<typeof OwnerDiscordNameSchema>;

/** Keyed by the character id the row already carries (`characterId`). */
export const OwnerDiscordNamesByCharacterSchema = z.record(
  z.string(),
  OwnerDiscordNameSchema,
);
export type OwnerDiscordNamesByCharacter = z.infer<
  typeof OwnerDiscordNamesByCharacterSchema
>;
