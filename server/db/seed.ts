import { z } from 'zod'
import data from '../../src/data/demo.json' with { type: 'json' }
import { initialState } from '../../src/lib/agenda.ts'
import type { LocalDatabase } from './local.ts'
import {
  appointments, attendanceHistory, attendanceStatus, boxes, centers, patients,
  professionals, sessions, specialties, waitingList,
} from './schema.ts'

// La plantilla usa un identificador reservado que la API no acepta como sesión de usuario.
export const templateId = '00000000-0000-0000-0000-000000000000'
const attendance = z.enum(attendanceStatus.enumValues)

export async function seedDemo(db: LocalDatabase) {
  const { agenda, waiting } = initialState(data)
  const entries = [...agenda, ...waiting]

  return db.transaction(async tx => {
    const inserted = await tx.insert(sessions).values({ id: templateId }).onConflictDoNothing().returning()
    if (!inserted.length) return false

    await tx.insert(centers).values(data.centros.map(row => ({
      id: row.centro_id, name: row.nombre, deisCode: row.codigo_deis,
      regionCode: row.region_codigo, communeCode: row.comuna_codigo,
    }))).onConflictDoNothing()
    await tx.insert(patients).values(entries.map(row => ({
      id: row.paciente_id, identifierType: row.tipo_identificador,
    }))).onConflictDoNothing()
    await tx.insert(specialties).values(entries.map(row => ({
      code: row.especialidad_codigo, name: row.especialidad,
    }))).onConflictDoNothing()
    await tx.insert(professionals).values(agenda.map(row => ({ id: row.profesional_id }))).onConflictDoNothing()
    await tx.insert(boxes).values(agenda.map(row => ({
      centerId: row.centro_id, code: row.box,
    }))).onConflictDoNothing()

    // Dos filas del historial coinciden en paciente, fecha y resultado. R7 necesita ambas.
    await tx.insert(attendanceHistory).values(data.historial_asistencia.map((row, index) => ({
      sourceRow: index + 1, patientId: row.paciente_id, day: row.fecha, status: attendance.parse(row.estado_final),
    }))).onConflictDoNothing()
    await tx.insert(appointments).values(agenda.map(row => ({
      sessionId: templateId,
      id: row.cita_id,
      patientId: row.paciente_id,
      professionalId: row.profesional_id,
      specialtyCode: row.especialidad_codigo,
      consultationType: row.tipo_consulta_codigo,
      centerId: row.centro_id,
      box: row.box,
      startsAt: row.fecha_hora,
      durationMinutes: row.duracion_min,
      status: row.estado,
    })))
    await tx.insert(waitingList).values(waiting.map(row => ({
      sessionId: templateId,
      patientId: row.paciente_id,
      centerId: row.centro_id,
      specialtyCode: row.especialidad_codigo,
      priority: row.prioridad,
      entered: row.fecha_ingreso,
    })))
    return true
  })
}
