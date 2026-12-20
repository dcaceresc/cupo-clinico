import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { eq, sql } from 'drizzle-orm'
import { DatabaseError } from 'pg'
import { connectLocal, migrateLocal } from '../../server/db/local.ts'
import { seedDemo, templateId } from '../../server/db/seed.ts'
import {
  appointments, attendanceHistory, centers, patients, recoveries, sessions, specialties, waitingList,
} from '../../server/db/schema.ts'
import data from '../../src/data/demo.json' with { type: 'json' }

const { db, close } = connectLocal('test')

before(async () => {
  const result = await db.execute(sql`select current_database() as name`)
  assert.equal(result.rows[0].name, 'cupo_test')
  await migrateLocal(db)
  await seedDemo(db)
})
after(close)

test('R1: repeat migrations and seed without changing the demo appointments', async () => {
  await migrateLocal(db)
  assert.equal(await seedDemo(db), false)
  const rows = await db.select({
    cita_id: appointments.id,
    fecha_hora: sql<string>`to_char(${appointments.startsAt}, 'YYYY-MM-DD HH24:MI')`,
    duracion_min: appointments.durationMinutes,
    profesional_id: appointments.professionalId,
    box: appointments.box,
    especialidad: specialties.name,
    especialidad_codigo: appointments.specialtyCode,
    tipo_consulta_codigo: appointments.consultationType,
    paciente_id: appointments.patientId,
    tipo_identificador: patients.identifierType,
    estado: appointments.status,
    centro_id: appointments.centerId,
  }).from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(specialties, eq(specialties.code, appointments.specialtyCode))
    .where(eq(appointments.sessionId, templateId))
    .orderBy(appointments.id)
  assert.deepEqual(rows, data.agenda.toSorted((a, b) => a.cita_id.localeCompare(b.cita_id)))
})

test('R3: preserve both centers and the full waiting list', async () => {
  const sites = await db.select({
    centro_id: centers.id, nombre: centers.name, codigo_deis: centers.deisCode,
    region_codigo: centers.regionCode, comuna_codigo: centers.communeCode,
  }).from(centers).orderBy(centers.id)
  assert.deepEqual(sites, data.centros)
  const list = await db.select({
    paciente_id: waitingList.patientId,
    tipo_identificador: patients.identifierType,
    centro_id: waitingList.centerId,
    especialidad: specialties.name,
    especialidad_codigo: waitingList.specialtyCode,
    prioridad: waitingList.priority,
    fecha_ingreso: waitingList.entered,
  }).from(waitingList)
    .innerJoin(patients, eq(patients.id, waitingList.patientId))
    .innerJoin(specialties, eq(specialties.code, waitingList.specialtyCode))
    .where(eq(waitingList.sessionId, templateId))
    .orderBy(waitingList.patientId)
  assert.deepEqual(list, data.lista_espera.toSorted((a, b) => a.paciente_id.localeCompare(b.paciente_id)))
})

test('R7: keep repeated historical visits and every attendance outcome', async () => {
  const history = await db.select({
    paciente_id: attendanceHistory.patientId,
    fecha: attendanceHistory.day,
    estado_final: attendanceHistory.status,
  }).from(attendanceHistory).orderBy(attendanceHistory.sourceRow)
  assert.deepEqual(history, data.historial_asistencia)
})

test('R5: reject a recovery linked to an appointment in another session and roll back', async () => {
  const id = randomUUID()
  await assert.rejects(db.transaction(async tx => {
    await tx.insert(sessions).values({ id })
    await tx.insert(recoveries).values({
      sessionId: id, appointmentId: data.agenda[0].cita_id, status: 'open', at: '2026-12-16 08:00',
    })
  }), (error: unknown) => error instanceof Error && error.cause instanceof DatabaseError
    && error.cause.code === '23503' && error.cause.constraint === 'recoveries_appointment_fk')
  assert.equal(await db.$count(sessions, eq(sessions.id, id)), 0)
})
