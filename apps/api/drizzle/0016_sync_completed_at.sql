-- Closed tickets take their last-updated time, so old tickets don't come back to the board.
UPDATE "tickets" SET "completed_at" = "tickets"."updated_at" FROM "statuses" WHERE "statuses"."id" = "tickets"."status_id" AND "statuses"."category" IN ('done', 'cancelled') AND "tickets"."completed_at" IS NULL;--> statement-breakpoint
UPDATE "tickets" SET "completed_at" = NULL FROM "statuses" WHERE "statuses"."id" = "tickets"."status_id" AND "statuses"."category" NOT IN ('done', 'cancelled') AND "tickets"."completed_at" IS NOT NULL;
