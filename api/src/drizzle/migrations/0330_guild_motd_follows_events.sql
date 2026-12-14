ALTER TABLE "guild_profiles" ADD COLUMN "ingame_motd_composed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guild_profiles" ADD COLUMN "motd_follows_events" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guild_profiles" ADD COLUMN "motd_events_opener" text;--> statement-breakpoint
ALTER TABLE "guild_profiles" ADD COLUMN "timezone" text;--> statement-breakpoint
ALTER TABLE "guild_profiles" ADD CONSTRAINT "guild_profiles_motd_events_opener_length" CHECK (char_length("guild_profiles"."motd_events_opener") <= 60);