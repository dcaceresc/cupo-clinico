import type { AgendaState, Appointment, DemoData } from './agenda-types.ts'
import { absenceCounts, automaticCloseTime, reference, stamp } from './agenda.ts'

export type Group = 'scheduled' | 'confirmed' | 'history'
export type Query = NonNullable<ReturnType<typeof parseQuery>>
type Slot = Pick<Appointment, 'cita_id' | 'fecha_hora' | 'especialidad' | 'box' | 'profesional_id' | 'duracion_min'>
type Reminder = Pick<Appointment, 'paciente_id' | 'fecha_hora' | 'especialidad'> & { absences: number }
type Snapshot = ReturnType<typeof agendaReader>
export type AgendaView = ReturnType<ReturnType<Snapshot>>
export type AgendaResponse = AgendaView & { version: number; serverNow: number; workspace?: string }
export type AgendaResult = AgendaResponse | { message: string }

const validDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(stamp(value)) &&
  new Date(stamp(value)).toISOString().slice(0, 10) === value
export const normalizePatientCode = (value: string) => value.toUpperCase().replace(/[-\s]/g, '')

export const replyLabels = {
  pending: 'Pendiente',
  accepted: 'Aceptó',
  rejected: 'Rechazó',
  unanswered: 'No contestó',
  unavailable: 'Descartada',
}
export const normalizeSearch = (value: string) => normalizePatientCode(value).normalize('NFD').replace(/\p{M}/gu, '')

export function parseQuery(params: URLSearchParams) {
  const group = params.get('group') ?? 'scheduled'
  const desde = params.get('desde')
  const hasta = params.get('hasta')
  const page = params.get('page') ?? '1'
  const limit = params.get('limit') ?? '20'
  if (
    (group !== 'scheduled' && group !== 'confirmed' && group !== 'history') ||
    (desde !== null && !validDate(desde)) ||
    (hasta !== null && !validDate(hasta)) ||
    (desde && hasta && desde > hasta) ||
    !/^[1-9]\d*$/.test(page) ||
    !Number.isSafeInteger(Number(page)) ||
    !/^[1-9]\d*$/.test(limit) ||
    Number(limit) > 100
  )
    return null
  return {
    group: group as Group,
    desde,
    hasta,
    page: Number(page),
    limit: Number(limit),
    patient: normalizePatientCode(params.get('patient') || ''),
    specialty: params.get('specialty'),
    professional: params.get('professional'),
    box: params.get('box'),
  }
}

export function agendaReader(data: DemoData) {
  const values = (key: 'especialidad' | 'profesional_id' | 'box') =>
    [...new Set(data.agenda.map(row => row[key]))].sort((a, b) => a.localeCompare(b, 'es'))
  const filters = { specialty: values('especialidad'), professional: values('profesional_id'), box: values('box') }
  const previous = data.agenda.filter(row => row.estado === 'cancelada').length
  const absences = absenceCounts(data.historial_asistencia)
  const withRisk = (row: Appointment) => ({ ...row, risk: (absences.get(row.paciente_id) ?? 0) >= 2 })

  // Crear el índice una vez por versión de la agenda. Al cambiar el rango solo se recorren los días indexados.
  return function snapshot(state: AgendaState) {
    const days = new Map<string, Appointment[]>()
    const slots: Slot[] = []
    let nextCloseAt: string | null = null
    const reminders: Reminder[] = []
    const report = { previous, missed: 0, reminders }
    for (const row of state.agenda) {
      const { cita_id, paciente_id, fecha_hora, especialidad, box, estado } = row
      const day = fecha_hora.slice(0, 10)
      // El reloj debe procesar también las citas que quedan fuera de la página o los filtros.
      const closeAt = automaticCloseTime(row)
      if (closeAt && (!nextCloseAt || closeAt < nextCloseAt)) nextCloseAt = closeAt
      if (!days.has(day)) days.set(day, [])
      days.get(day)!.push(row)
      if (state.recoveries[cita_id]?.status === 'open')
        slots.push({
          cita_id,
          fecha_hora,
          especialidad,
          box,
          profesional_id: row.profesional_id,
          duracion_min: row.duracion_min,
        })
      if (estado === 'no_asistio') report.missed++
      const missed = absences.get(paciente_id) ?? 0
      if (['agendada', 'confirmada'].includes(estado) && fecha_hora >= reference && missed >= 2)
        report.reminders.push({ paciente_id, fecha_hora, especialidad, absences: missed })
    }
    slots.sort((a, b) => a.fecha_hora.localeCompare(b.fecha_hora))
    report.reminders.sort((a, b) => b.absences - a.absences || a.fecha_hora.localeCompare(b.fecha_hora))
    const dates = [...days.keys()].sort()
    for (const rows of days.values())
      rows.sort((a, b) => a.fecha_hora.localeCompare(b.fecha_hora) || a.cita_id.localeCompare(b.cita_id))

    function collect({ desde, hasta, patient, specialty, professional, box }: Partial<Query>) {
      const groups: Record<Group, Appointment[]> = { scheduled: [], confirmed: [], history: [] }
      for (const date of dates) {
        if (desde && date < desde) continue
        if (hasta && date > hasta) break
        for (const row of days.get(date)!) {
          if (
            (patient && !normalizePatientCode(row.paciente_id).includes(patient)) ||
            (specialty && row.especialidad !== specialty) ||
            (professional && row.profesional_id !== professional) ||
            (box && row.box !== box)
          )
            continue
          const tab =
            row.estado === 'agendada'
              ? 'scheduled'
              : ['confirmada', 'llego'].includes(row.estado)
                ? 'confirmed'
                : 'history'
          groups[tab].push(row)
        }
      }
      groups.history.reverse()
      return groups
    }

    const all = collect({})
    return function query(filtersQuery: Query, id?: string) {
      const { desde, hasta, group, limit, patient, specialty, professional, box } = filtersQuery
      const groups = desde || hasta || patient || specialty || professional || box ? collect(filtersQuery) : all
      const counts: Record<Group, number> = {
        scheduled: groups.scheduled.length,
        confirmed: groups.confirmed.length,
        history: groups.history.length,
      }
      const appointment = id && state.agenda.find(row => row.cita_id === id)
      const matches = groups[group]
      const total = matches.length
      const page = pagination(total, filtersQuery).page
      const start = (page - 1) * limit
      return {
        state: { ...state, agenda: matches.slice(start, start + limit).map(withRisk) },
        pagination: { desde, hasta, group, page, limit, counts, total },
        filters,
        report,
        slots,
        nextCloseAt,
        appointment: appointment && withRisk(appointment),
      }
    }
  }
}

// Los recursos v1 comparten los límites y la normalización con la agenda original.
export const resourceFilters = {
  session: [],
  clock: [],
  appointments: ['page', 'limit', 'group', 'desde', 'hasta', 'patient', 'specialty', 'professional', 'box', 'center'],
  appointment: [],
  events: ['page', 'limit'],
  waiting: ['page', 'limit', 'center', 'specialty', 'patient', 'priority'],
  slots: ['page', 'limit', 'desde', 'hasta', 'specialty', 'professional', 'box', 'center'],
  candidates: ['page', 'limit'],
  offers: ['search', 'page', 'limit', 'appointment', 'patient', 'reply', 'desde', 'hasta'],
  metrics: [],
  reminders: ['page', 'limit', 'patient', 'specialty', 'desde', 'hasta'],
  specialties: ['page', 'limit'],
  professionals: ['page', 'limit'],
  centers: ['page', 'limit'],
  boxes: ['page', 'limit', 'center'],
} as const

export type Resource = keyof typeof resourceFilters
export type ResourceQuery = Query & {
  resource: Resource
  id: string
  center?: string
  priority?: string
  search?: string
  reply?: string
  appointment?: string
}

export function pagination(total: number, { page, limit }: Pick<Query, 'page' | 'limit'>) {
  return { total, page: Math.min(page, Math.max(1, Math.ceil(total / limit))), limit }
}

export function slicePage<T>(rows: T[], query: Pick<Query, 'page' | 'limit'>) {
  const info = pagination(rows.length, query)
  const start = (info.page - 1) * info.limit
  return { items: rows.slice(start, start + info.limit), pagination: info }
}
