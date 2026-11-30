DROP INDEX "idx_event_signups_event_id";--> statement-breakpoint
CREATE INDEX "game_activity_sessions_open_started_idx" ON "game_activity_sessions" USING btree ("started_at") WHERE "game_activity_sessions"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "game_activity_sessions_ended_idx" ON "game_activity_sessions" USING btree ("ended_at");--> statement-breakpoint
CREATE INDEX "idx_activity_log_entity_character" ON "activity_log" USING btree ("entity_type",("metadata"->>'characterId'),"created_at") WHERE ("activity_log"."metadata"->>'characterId') IS NOT NULL;