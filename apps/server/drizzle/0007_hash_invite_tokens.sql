ALTER TABLE "invites" DROP CONSTRAINT "invites_token_unique";--> statement-breakpoint
ALTER TABLE "invites" ADD COLUMN "token_hash" text;--> statement-breakpoint
ALTER TABLE "invites" ADD COLUMN "token_hint" text;--> statement-breakpoint
UPDATE "invites" SET "token_hash" = encode(sha256(convert_to("token", 'UTF8')), 'hex'), "token_hint" = right("token", 8);--> statement-breakpoint
ALTER TABLE "invites" ALTER COLUMN "token_hash" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "invites" ALTER COLUMN "token_hint" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "invites" DROP COLUMN "token";--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_token_hash_unique" UNIQUE("token_hash");
