import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const appointmentStatus = pgEnum('appointment_status', [
  'agendada',
  'confirmada',
  'llego',
  'atendida',
  'cancelada',
  'no_asistio',
])
export const waitingPriority = pgEnum('waiting_priority', ['Alta', 'Media', 'Baja'])
export const attendanceStatus = pgEnum('attendance_status', ['asistio', 'no_asistio', 'cancelada'])
export const recoveryStatus = pgEnum('recovery_status', ['open', 'late', 'exhausted', 'assigned'])
export const offerReply = pgEnum('offer_reply', ['pending', 'accepted', 'rejected', 'unanswered', 'unavailable'])

// Las horas de la agenda son locales. Los instantes del servidor se guardan por separado.
const localTime = (name: string) => timestamp(name, { mode: 'string', precision: 0 })

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    version: integer('version').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    check('session_version_nonnegative', sql`${table.version} >= 0`),
    index('sessions_updated_idx').on(table.updatedAt),
  ],
)

const sessionId = () =>
  uuid('session_id')
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' })

export const simulationClocks = pgTable('simulation_clocks', {
  sessionId: sessionId().primaryKey(),
  at: localTime('at').notNull(),
  startedAt: bigint('started_at_ms', { mode: 'number' }).notNull(),
  day: date('day').notNull(),
})

export const patients = pgTable('patients', {
  id: text('id').primaryKey(),
  identifierType: text('identifier_type').notNull(),
})

export const professionals = pgTable('professionals', {
  id: text('id').primaryKey(),
})

export const specialties = pgTable('specialties', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
})

export const centers = pgTable('centers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  deisCode: text('deis_code').notNull(),
  regionCode: text('region_code').notNull(),
  communeCode: text('commune_code').notNull(),
})

export const boxes = pgTable(
  'boxes',
  {
    centerId: text('center_id')
      .notNull()
      .references(() => centers.id),
    code: text('code').notNull(),
  },
  table => [primaryKey({ columns: [table.centerId, table.code] })],
)

const patientId = () =>
  text('patient_id')
    .notNull()
    .references(() => patients.id)
const specialtyCode = () =>
  text('specialty_code')
    .notNull()
    .references(() => specialties.code)

// El historial previo es común a las sesiones y admite varias consultas del mismo paciente en un día.
export const attendanceHistory = pgTable('attendance_history', {
  sourceRow: integer('source_row').primaryKey(),
  patientId: patientId(),
  day: date('day').notNull(),
  status: attendanceStatus('status').notNull(),
})

export const appointments = pgTable(
  'appointments',
  {
    position: bigint('position', { mode: 'number' }).generatedAlwaysAsIdentity(),
    sessionId: sessionId(),
    id: text('id').notNull(),
    patientId: patientId(),
    professionalId: text('professional_id')
      .notNull()
      .references(() => professionals.id),
    specialtyCode: specialtyCode(),
    consultationType: text('consultation_type').notNull(),
    centerId: text('center_id').notNull(),
    box: text('box').notNull(),
    startsAt: localTime('starts_at').notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    status: appointmentStatus('status').notNull(),
  },
  table => [
    primaryKey({ columns: [table.sessionId, table.id] }),
    foreignKey({ columns: [table.centerId, table.box], foreignColumns: [boxes.centerId, boxes.code] }),
    index('appointments_day_idx').on(table.sessionId, table.startsAt, table.id),
    index('appointments_patient_idx').on(table.sessionId, table.patientId, table.startsAt),
    index('appointments_schedule_idx').on(table.sessionId, table.specialtyCode, table.professionalId, table.startsAt),
    check('appointment_duration_positive', sql`${table.durationMinutes} > 0`),
  ],
)

export const waitingList = pgTable(
  'waiting_list',
  {
    position: bigint('position', { mode: 'number' }).generatedAlwaysAsIdentity(),
    sessionId: sessionId(),
    patientId: patientId(),
    centerId: text('center_id')
      .notNull()
      .references(() => centers.id),
    specialtyCode: specialtyCode(),
    priority: waitingPriority('priority').notNull(),
    entered: date('entered').notNull(),
  },
  table => [
    primaryKey({ columns: [table.sessionId, table.centerId, table.specialtyCode, table.patientId] }),
    index('waiting_page_idx').on(
      table.sessionId,
      table.priority,
      table.entered,
      table.patientId,
      table.centerId,
      table.specialtyCode,
    ),
    index('waiting_candidates_idx').on(
      table.sessionId,
      table.centerId,
      table.specialtyCode,
      table.priority,
      table.entered,
      table.patientId,
    ),
  ],
)

// Las referencias compuestas impiden vincular una recuperación o evento a otra sesión.
const appointmentKey = () => ({
  // Distinguir una hora manual de una operación del reloj en el segundo cero.
  withSeconds: boolean('with_seconds').notNull().default(false),
  sessionId: uuid('session_id').notNull(),
  appointmentId: text('appointment_id').notNull(),
})

export const recoveries = pgTable(
  'recoveries',
  {
    ...appointmentKey(),
    status: recoveryStatus('status').notNull(),
    at: localTime('at').notNull(),
  },
  table => [
    primaryKey({ columns: [table.sessionId, table.appointmentId] }),
    foreignKey({
      name: 'recoveries_appointment_fk',
      columns: [table.sessionId, table.appointmentId],
      foreignColumns: [appointments.sessionId, appointments.id],
    }).onDelete('cascade'),
  ],
)

export const offers = pgTable(
  'offers',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    ...appointmentKey(),
    patientId: patientId(),
    priority: waitingPriority('priority').notNull(),
    entered: date('entered').notNull(),
    at: localTime('at').notNull(),
    actor: text('actor').notNull(),
    reply: offerReply('reply').notNull().default('pending'),
    respondedAt: localTime('responded_at'),
    responseWithSeconds: boolean('response_with_seconds').notNull().default(false),
    answeredBy: text('answered_by'),
  },
  table => [
    index('offers_history_idx').on(table.sessionId, table.appointmentId, table.id),
    uniqueIndex('offers_pending_idx')
      .on(table.sessionId, table.appointmentId)
      .where(sql`${table.reply} = 'pending'`),
    foreignKey({
      name: 'offers_recovery_fk',
      columns: [table.sessionId, table.appointmentId],
      foreignColumns: [recoveries.sessionId, recoveries.appointmentId],
    }).onDelete('cascade'),
  ],
)

export const appointmentEvents = pgTable(
  'appointment_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    ...appointmentKey(),
    at: localTime('at').notNull(),
    label: text('label').notNull(),
    detail: text('detail').notNull(),
    actor: text('actor').notNull(),
  },
  table => [
    index('events_appointment_idx').on(table.sessionId, table.appointmentId, table.id),
    foreignKey({
      name: 'events_appointment_fk',
      columns: [table.sessionId, table.appointmentId],
      foreignColumns: [appointments.sessionId, appointments.id],
    }).onDelete('cascade'),
  ],
)
