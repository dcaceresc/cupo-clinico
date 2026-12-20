CREATE TYPE "public"."appointment_status" AS ENUM('agendada', 'confirmada', 'llego', 'atendida', 'cancelada', 'no_asistio');--> statement-breakpoint
CREATE TYPE "public"."attendance_status" AS ENUM('asistio', 'no_asistio', 'cancelada');--> statement-breakpoint
CREATE TYPE "public"."offer_reply" AS ENUM('pending', 'accepted', 'rejected', 'unanswered', 'unavailable');--> statement-breakpoint
CREATE TYPE "public"."recovery_status" AS ENUM('open', 'late', 'exhausted', 'assigned');--> statement-breakpoint
CREATE TYPE "public"."waiting_priority" AS ENUM('Alta', 'Media', 'Baja');--> statement-breakpoint
CREATE TABLE "appointment_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "appointment_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"session_id" uuid NOT NULL,
	"appointment_id" text NOT NULL,
	"at" timestamp(0) NOT NULL,
	"label" text NOT NULL,
	"detail" text NOT NULL,
	"actor" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "appointments" (
	"session_id" uuid NOT NULL,
	"id" text NOT NULL,
	"patient_id" text NOT NULL,
	"professional_id" text NOT NULL,
	"specialty_code" text NOT NULL,
	"consultation_type" text NOT NULL,
	"center_id" text NOT NULL,
	"box" text NOT NULL,
	"starts_at" timestamp(0) NOT NULL,
	"duration_minutes" integer NOT NULL,
	"status" "appointment_status" NOT NULL,
	CONSTRAINT "appointments_session_id_id_pk" PRIMARY KEY("session_id","id"),
	CONSTRAINT "appointment_duration_positive" CHECK ("appointments"."duration_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "attendance_history" (
	"source_row" integer PRIMARY KEY NOT NULL,
	"patient_id" text NOT NULL,
	"day" date NOT NULL,
	"status" "attendance_status" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "boxes" (
	"center_id" text NOT NULL,
	"code" text NOT NULL,
	CONSTRAINT "boxes_center_id_code_pk" PRIMARY KEY("center_id","code")
);
--> statement-breakpoint
CREATE TABLE "centers" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"deis_code" text NOT NULL,
	"region_code" text NOT NULL,
	"commune_code" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "offers" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "offers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"session_id" uuid NOT NULL,
	"appointment_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"priority" "waiting_priority" NOT NULL,
	"entered" date NOT NULL,
	"at" timestamp(0) NOT NULL,
	"actor" text NOT NULL,
	"reply" "offer_reply" DEFAULT 'pending' NOT NULL,
	"responded_at" timestamp(0),
	"answered_by" text
);
--> statement-breakpoint
CREATE TABLE "patients" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier_type" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "professionals" (
	"id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recoveries" (
	"session_id" uuid NOT NULL,
	"appointment_id" text NOT NULL,
	"status" "recovery_status" NOT NULL,
	"at" timestamp(0) NOT NULL,
	CONSTRAINT "recoveries_session_id_appointment_id_pk" PRIMARY KEY("session_id","appointment_id")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_version_nonnegative" CHECK ("sessions"."version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "simulation_clocks" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"at" timestamp(0) NOT NULL,
	"started_at_ms" bigint NOT NULL,
	"day" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "specialties" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "waiting_list" (
	"session_id" uuid NOT NULL,
	"patient_id" text NOT NULL,
	"center_id" text NOT NULL,
	"specialty_code" text NOT NULL,
	"priority" "waiting_priority" NOT NULL,
	"entered" date NOT NULL,
	CONSTRAINT "waiting_list_session_id_center_id_specialty_code_patient_id_pk" PRIMARY KEY("session_id","center_id","specialty_code","patient_id")
);
--> statement-breakpoint
ALTER TABLE "appointment_events" ADD CONSTRAINT "events_appointment_fk" FOREIGN KEY ("session_id","appointment_id") REFERENCES "public"."appointments"("session_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_specialty_code_specialties_code_fk" FOREIGN KEY ("specialty_code") REFERENCES "public"."specialties"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_center_id_box_boxes_center_id_code_fk" FOREIGN KEY ("center_id","box") REFERENCES "public"."boxes"("center_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_history" ADD CONSTRAINT "attendance_history_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boxes" ADD CONSTRAINT "boxes_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_recovery_fk" FOREIGN KEY ("session_id","appointment_id") REFERENCES "public"."recoveries"("session_id","appointment_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recoveries" ADD CONSTRAINT "recoveries_appointment_fk" FOREIGN KEY ("session_id","appointment_id") REFERENCES "public"."appointments"("session_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulation_clocks" ADD CONSTRAINT "simulation_clocks_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_list" ADD CONSTRAINT "waiting_list_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_list" ADD CONSTRAINT "waiting_list_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_list" ADD CONSTRAINT "waiting_list_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_list" ADD CONSTRAINT "waiting_list_specialty_code_specialties_code_fk" FOREIGN KEY ("specialty_code") REFERENCES "public"."specialties"("code") ON DELETE no action ON UPDATE no action;