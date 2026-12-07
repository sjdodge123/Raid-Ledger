CREATE TABLE "user_stream_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"platform" varchar(16) NOT NULL,
	"handle" varchar(100) NOT NULL,
	"twitch_user_id" varchar(32),
	"verified_at" timestamp,
	"announce_opt_in" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_stream_links_user_platform_uq" UNIQUE("user_id","platform"),
	CONSTRAINT "user_stream_links_platform_check" CHECK ("user_stream_links"."platform" IN ('twitch', 'youtube', 'kick'))
);
--> statement-breakpoint
ALTER TABLE "user_stream_links" ADD CONSTRAINT "user_stream_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "user_stream_links_twitch_user_id_uq" ON "user_stream_links" USING btree ("twitch_user_id") WHERE "user_stream_links"."twitch_user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "user_stream_links_platform_idx" ON "user_stream_links" USING btree ("platform");