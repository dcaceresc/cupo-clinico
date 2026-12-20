import type { Appointment, WaitingEntry } from '../../src/lib/agenda-types.ts'

export const templateId = '00000000-0000-0000-0000-000000000000'

export function appointmentRow(sessionId: string, row: Appointment) {
  return {
    sessionId,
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
  }
}

export function waitingRow(sessionId: string, row: WaitingEntry) {
  return {
    sessionId,
    patientId: row.paciente_id,
    centerId: row.centro_id,
    specialtyCode: row.especialidad_codigo,
    priority: row.prioridad,
    entered: row.fecha_ingreso,
  }
}
