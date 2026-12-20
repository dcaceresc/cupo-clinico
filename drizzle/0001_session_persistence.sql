ALTER TABLE "appointment_events" ADD COLUMN "with_seconds" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "position" bigint NOT NULL GENERATED ALWAYS AS IDENTITY (sequence name "appointments_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1);--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "with_seconds" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "response_with_seconds" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "recoveries" ADD COLUMN "with_seconds" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "waiting_list" ADD COLUMN "position" bigint NOT NULL GENERATED ALWAYS AS IDENTITY (sequence name "waiting_list_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1);--> statement-breakpoint
CREATE INDEX "events_appointment_idx" ON "appointment_events" USING btree ("session_id","appointment_id","id");--> statement-breakpoint
CREATE INDEX "appointments_day_idx" ON "appointments" USING btree ("session_id","starts_at","id");--> statement-breakpoint
CREATE INDEX "appointments_patient_idx" ON "appointments" USING btree ("session_id","patient_id","starts_at");--> statement-breakpoint
CREATE INDEX "appointments_schedule_idx" ON "appointments" USING btree ("session_id","specialty_code","professional_id","starts_at");--> statement-breakpoint
CREATE INDEX "offers_history_idx" ON "offers" USING btree ("session_id","appointment_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "offers_pending_idx" ON "offers" USING btree ("session_id","appointment_id") WHERE "offers"."reply" = 'pending';--> statement-breakpoint
CREATE INDEX "sessions_updated_idx" ON "sessions" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "waiting_candidates_idx" ON "waiting_list" USING btree ("session_id","center_id","specialty_code","priority","entered","patient_id");--> statement-breakpoint
-- Drizzle no genera restricciones de exclusión. R6 permite dos citas contiguas.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE appointments ADD CONSTRAINT appointments_room_overlap
  EXCLUDE USING gist (
    session_id WITH =, center_id WITH =, box WITH =,
    tsrange(starts_at, starts_at + duration_minutes * interval '1 minute', '[)') WITH &&
  ) WHERE (status NOT IN ('cancelada', 'no_asistio'));
