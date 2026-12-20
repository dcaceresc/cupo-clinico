import type { AgendaState, DemoData } from './agenda-types.ts'
import type { ResourceQuery } from './agenda-query.ts'
import { agendaReader, normalizePatientCode, normalizeSearch, replyLabels, slicePage } from './agenda-query.ts'
import { automaticCloseTime, availableCandidates, risk, simulatedTime, waitingOrder } from './agenda.ts'

const compare = (a: string, b: string) => a.localeCompare(b)
const unique = <T>(rows: T[]) => [...new Set(rows)].sort()

// Adaptar la demo local y las sesiones de archivos y Redis al mismo contrato que las proyecciones SQL.
export function memoryResource(data: DemoData, state: AgendaState, q: ResourceQuery, now: number) {
  const { agenda, waiting, events, recoveries, clock } = state
  const dateMatches = (at: string) =>
    (!q.desde || at.slice(0, 10) >= q.desde) && (!q.hasta || at.slice(0, 10) <= q.hasta)
  const person = (id: string) => normalizePatientCode(id).includes(q.patient)
  const specialty = (name: string) => !q.specialty || q.specialty === name
  const center = (id: string) => !q.center || q.center === id
  const appointment = agenda.find(row => row.cita_id === q.id)
  switch (q.resource) {
    case 'clock': {
      const deadlines = agenda.flatMap(row => {
        const end = automaticCloseTime(row)
        return end ? [end] : recoveries[row.cita_id]?.status === 'open' ? [row.fecha_hora] : []
      })
      const pendingCount = Object.values(recoveries).filter(row => row.status === 'open').length
      return {
        pendingCount,
        clock: clock ?? null,
        simulatedAt: simulatedTime(clock, now),
        nextCloseAt: deadlines.sort()[0] ?? null,
      }
    }
    case 'appointments': {
      const filtered = q.center ? { ...state, agenda: agenda.filter(a => center(a.centro_id)) } : state
      const view = agendaReader(data)(filtered)(q)
      const { page, limit, total, counts } = view.pagination
      return { items: view.state.agenda, pagination: { page, limit, total, counts } }
    }
    case 'appointment':
      return appointment
        ? { ...appointment, risk: risk(data.historial_asistencia, appointment.paciente_id) }
        : ('missingAppointment' as const)
    case 'events':
      return appointment
        ? slicePage(
            events.filter(row => row.appointment === q.id),
            q,
          )
        : ('missingAppointment' as const)
    case 'waiting':
      return slicePage(
        waiting
          .filter(
            row =>
              center(row.centro_id) &&
              specialty(row.especialidad) &&
              person(row.paciente_id) &&
              (!q.priority || row.prioridad === q.priority),
          )
          .sort(
            (a, b) =>
              waitingOrder(a, b) ||
              compare(a.centro_id, b.centro_id) ||
              compare(a.especialidad_codigo, b.especialidad_codigo),
          ),
        q,
      )
    case 'slots':
      return slicePage(
        agenda
          .filter(
            row =>
              recoveries[row.cita_id]?.status === 'open' &&
              dateMatches(row.fecha_hora) &&
              specialty(row.especialidad) &&
              center(row.centro_id) &&
              (!q.box || q.box === row.box) &&
              (!q.professional || q.professional === row.profesional_id),
          )
          .sort((a, b) => compare(a.fecha_hora, b.fecha_hora) || compare(a.cita_id, b.cita_id))
          .map(({ cita_id, fecha_hora, especialidad, box, profesional_id, duracion_min, centro_id }) => {
            const { paciente_id, priority } = recoveries[cita_id].offers.at(-1)!
            return {
              cita_id,
              fecha_hora,
              especialidad,
              box,
              profesional_id,
              duracion_min,
              centro_id,
              paciente_id,
              priority,
            }
          }),
        q,
      )
    case 'candidates':
      return appointment && recoveries[q.id]?.status === 'open'
        ? slicePage(availableCandidates(state, appointment, recoveries[q.id]), q)
        : ('missingSlot' as const)
    case 'offers': {
      const search = normalizeSearch(q.search ?? '')
      return slicePage(
        Object.entries(recoveries)
          .flatMap(([cita_id, recovery]) =>
            recovery.offers.map(offer => ({ ...offer, cita_id, id: cita_id + ':' + offer.paciente_id })),
          )
          .filter(
            row =>
              !search ||
              [row.cita_id, row.paciente_id, replyLabels[row.reply]].some(value =>
                normalizeSearch(value).includes(search),
              ),
          )
          .filter(
            row =>
              (!q.appointment || row.cita_id === q.appointment) &&
              person(row.paciente_id) &&
              (!q.reply || row.reply === q.reply) &&
              dateMatches(row.at),
          )
          .sort(
            (a, b) =>
              compare(b.at.padEnd(19, ':00'), a.at.padEnd(19, ':00')) ||
              compare(a.cita_id, b.cita_id) ||
              compare(a.paciente_id, b.paciente_id),
          ),
        q,
      )
    }
    case 'metrics': {
      const rows = Object.values(recoveries)
      return {
        released: rows.filter(row => row.status !== 'late').length,
        assigned: rows.filter(row => row.status === 'assigned').length,
        late: rows.filter(row => row.status === 'late').length,
        exhausted: rows.filter(row => row.status === 'exhausted').length,
        previous: data.agenda.filter(row => row.estado === 'cancelada').length,
        missed: agenda.filter(row => row.estado === 'no_asistio').length,
      }
    }
    case 'reminders':
      return slicePage(
        agendaReader(data)(state)(q).report.reminders.filter(
          row => person(row.paciente_id) && specialty(row.especialidad) && dateMatches(row.fecha_hora),
        ),
        q,
      )
    case 'centers':
      return slicePage(
        [...data.centros].sort((a, b) => compare(a.centro_id, b.centro_id)),
        q,
      )
    case 'professionals':
      return slicePage(
        unique(data.agenda.map(row => row.profesional_id)).map(profesional_id => ({ profesional_id })),
        q,
      )
    case 'specialties':
      return slicePage(
        [
          ...new Map(
            [...data.agenda, ...data.lista_espera].map(({ especialidad_codigo, especialidad }) => [
              especialidad_codigo,
              { especialidad_codigo, especialidad },
            ]),
          ).values(),
        ].sort((a, b) => compare(a.especialidad_codigo, b.especialidad_codigo)),
        q,
      )
    case 'boxes':
      return slicePage(
        [
          ...new Map(
            data.agenda
              .filter(row => center(row.centro_id))
              .map(({ centro_id, box }) => [centro_id + ':' + box, { centro_id, box }]),
          ).values(),
        ].sort((a, b) => compare(a.centro_id, b.centro_id) || compare(a.box, b.box)),
        q,
      )
  }
}
