import { desc, eq, sql } from 'drizzle-orm'
import type { AgendaState, DemoData } from '../../src/lib/agenda-types.ts'
import type { Database, Transaction } from '../../server/db/connection.ts'
import { templateId } from '../../server/db/rows.ts'
import {
  appointments,
  appointmentEvents,
  attendanceHistory,
  centers,
  offers,
  patients,
  recoveries,
  sessions,
  simulationClocks,
  specialties,
  waitingList,
} from '../../server/db/schema.ts'

async function readRows(tx: Transaction, key: string) {
  const agenda = await tx
    .select({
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
    })
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(specialties, eq(specialties.code, appointments.specialtyCode))
    .where(eq(appointments.sessionId, key))
    .orderBy(appointments.position)
  const waiting = await tx
    .select({
      paciente_id: waitingList.patientId,
      tipo_identificador: patients.identifierType,
      centro_id: waitingList.centerId,
      especialidad: specialties.name,
      especialidad_codigo: waitingList.specialtyCode,
      prioridad: waitingList.priority,
      fecha_ingreso: waitingList.entered,
    })
    .from(waitingList)
    .innerJoin(patients, eq(patients.id, waitingList.patientId))
    .innerJoin(specialties, eq(specialties.code, waitingList.specialtyCode))
    .where(eq(waitingList.sessionId, key))
    .orderBy(waitingList.position)
  return { agenda, waiting }
}

const snapshot = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const

export function readTemplate(db: Database): Promise<DemoData> {
  return db.transaction(async tx => {
    const { agenda, waiting } = await readRows(tx, templateId)
    if (!agenda.length) throw new Error('Missing demo template.')
    const sites = await tx
      .select({
        centro_id: centers.id,
        nombre: centers.name,
        codigo_deis: centers.deisCode,
        region_codigo: centers.regionCode,
        comuna_codigo: centers.communeCode,
      })
      .from(centers)
      .orderBy(centers.id)
    const history = await tx
      .select({
        paciente_id: attendanceHistory.patientId,
        fecha: attendanceHistory.day,
        estado_final: attendanceHistory.status,
      })
      .from(attendanceHistory)
      .orderBy(attendanceHistory.sourceRow)
    return { agenda, lista_espera: waiting, centros: sites, historial_asistencia: history }
  }, snapshot)
}

const time = (value: string, seconds = false) => value.slice(0, seconds ? 19 : 16)

// Todas las tablas deben reflejar la misma versión aunque otra petición guarde en paralelo.
export function readSession(db: Database, key: string) {
  return db.transaction(async tx => {
    const [session] = await tx.select().from(sessions).where(eq(sessions.id, key))
    if (!session) return null
    const state: AgendaState = { ...(await readRows(tx, key)), recoveries: {}, events: [] }
    const [clock] = await tx.select().from(simulationClocks).where(eq(simulationClocks.sessionId, key))
    if (clock) state.clock = { at: time(clock.at), startedAt: clock.startedAt, day: clock.day }

    for (const row of await tx.select().from(recoveries).where(eq(recoveries.sessionId, key))) {
      state.recoveries[row.appointmentId] = { at: time(row.at, row.withSeconds), status: row.status, offers: [] }
    }
    for (const row of await tx.select().from(offers).where(eq(offers.sessionId, key)).orderBy(offers.id)) {
      state.recoveries[row.appointmentId].offers.push({
        paciente_id: row.patientId,
        priority: row.priority,
        entered: row.entered,
        at: time(row.at, row.withSeconds),
        actor: row.actor,
        reply: row.reply,
        ...(row.respondedAt && { respondedAt: time(row.respondedAt, row.responseWithSeconds) }),
        ...(row.answeredBy && { answeredBy: row.answeredBy }),
      })
    }
    const entries = await tx
      .select()
      .from(appointmentEvents)
      .where(eq(appointmentEvents.sessionId, key))
      .orderBy(desc(appointmentEvents.id))
    state.events = entries.map(row => ({
      appointment: row.appointmentId,
      at: time(row.at, row.withSeconds),
      label: row.label,
      detail: row.detail,
      actor: row.actor,
    }))
    return { state, version: session.version }
  }, snapshot)
}
