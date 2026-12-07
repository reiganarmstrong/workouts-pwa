CREATE TABLE "user_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"default_unit" text DEFAULT 'lb' NOT NULL,
	"default_rest_timer_seconds" integer DEFAULT 90 NOT NULL,
	"bar_weight_lb" double precision DEFAULT 45 NOT NULL,
	"bar_weight_kg" double precision DEFAULT 20 NOT NULL,
	"plates_lb" jsonb DEFAULT '[45,35,25,10,5,2.5]'::jsonb NOT NULL,
	"plates_kg" jsonb DEFAULT '[25,20,15,10,5,2.5,1.25]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_preferences_synced_at_idx" ON "user_preferences" USING btree ("synced_at");