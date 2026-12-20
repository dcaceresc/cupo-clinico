import type { AgendaAction, AgendaState, Appointment, Clock, DemoData, History, NextStatus, Offer, Recovery, Reply, Status, WaitingEntry } from './agenda-types.ts'

export const reference = '2026-12-16 12:00'
const firstMinute = '2026-12-16 00:00'
const lastMinute = '2026-12-18 23:59'
export const priority = { Alta: 0, Media: 1, Baja: 2 }
const occupiesTime = (row: Appointment) => !['cancelada', 'no_asistio'].includes(row.estado)
const actor = 'Secretaria'
export const routes: Partial<Record<Status, NextStatus[]>> = {
  agendada: ['confirmada', 'cancelada', 'no_asistio'],
  confirmada: ['llego', 'cancelada', 'no_asistio'],
  llego: ['atendida'],
}
export const statusLabels: Record<Status, string> = {
  agendada: 'Agendada', confirmada: 'Confirmada', llego: 'Llegó',
  atendida: 'Atendida', cancelada: 'Cancelada', no_asistio: 'No asistió',
}
export const waitingOrder = (a: WaitingEntry, b: WaitingEntry) => priority[a.prioridad] - priority[b.prioridad]
  || a.fecha_ingreso.localeCompare(b.fecha_ingreso) || a.paciente_id.localeCompare(b.paciente_id)
const minute = 60_000
// Usar UTC solo para calcular diferencias entre las horas locales de la simulación.
export const stamp = (value: string) => Date.parse(value.replace(' ', 'T') + (value.length === 10 ? 'T00:00Z' : 'Z'))
const end = (appointment: Appointment) => stamp(appointment.fecha_hora) + appointment.duracion_min * minute

const localTime = (milliseconds: number) => new Date(milliseconds).toISOString().slice(0, 19).replace('T', ' ')
export const manualAbsenceStart = (row: Appointment) => localTime(stamp(row.fecha_hora) + minute).slice(0, 16)

// El tiempo transcurrido permite recuperar los segundos al recargar o volver de una pestaña suspendida.
export function simulatedTime(clock: Clock | undefined, now = Date.now()) {
  if (!clock) return reference + ':00'
  const elapsed = Math.max(0, now - clock.startedAt)
  return localTime(Math.min(stamp(clock.at) + elapsed, stamp(lastMinute) + 59_000))
}

export function initialState(data: Pick<DemoData, 'agenda' | 'lista_espera'>): AgendaState {
  if (!data.agenda.every((row): row is Appointment => Object.hasOwn(statusLabels, row.estado))
    || !data.lista_espera.every((row): row is WaitingEntry => Object.hasOwn(priority, row.prioridad))) {
    throw new Error('Invalid demo status or priority.')
  }
  return { agenda: structuredClone(data.agenda), waiting: structuredClone(data.lista_espera), recoveries: {}, events: [] }
}

const overlaps = (a: Appointment, b: Appointment) => stamp(a.fecha_hora) < end(b) && stamp(b.fecha_hora) < end(a)
const sameQueue = (a: Appointment | WaitingEntry, b: Appointment) => a.centro_id === b.centro_id && a.especialidad_codigo === b.especialidad_codigo

export function candidates(state: AgendaState, appointment: Appointment, offers: Offer[] = []) {
  const excluded = new Set(offers.map(offer => offer.paciente_id))
  for (const other of state.agenda) {
    if (occupiesTime(other) && overlaps(other, appointment)) excluded.add(other.paciente_id)
  }
  return state.waiting.filter(person =>
    sameQueue(person, appointment) && !excluded.has(person.paciente_id)
  ).sort(waitingOrder)
}

export function absenceCounts(history: History, at = reference) {
  const start = new Date(stamp(at) - 90 * 24 * 60 * minute).toISOString().slice(0, 10)
  const counts = new Map<string, number>()
  for (const { paciente_id, estado_final, fecha } of history) {
    if (estado_final === 'no_asistio' && fecha >= start && fecha <= at.slice(0, 10))
      counts.set(paciente_id, (counts.get(paciente_id) || 0) + 1)
  }
  return counts
}

export function absenceCount(history: History, patient: string, at?: string) {
  return absenceCounts(history, at).get(patient) || 0
}

export const risk = (history: History, patient: string, at?: string) => absenceCount(history, patient, at) >= 2

const event = (state: AgendaState, appointment: Appointment, at: string, label: string, detail: string) =>
  state.events.unshift({ appointment: appointment.cita_id, at, label, detail, actor })

export function slotOccupied(state: AgendaState, appointment: Appointment) {
  return state.agenda.some((other) => other.cita_id !== appointment.cita_id
    && other.centro_id === appointment.centro_id && other.box === appointment.box
    && occupiesTime(other)
    && overlaps(other, appointment))
}

function validTime(at: unknown): at is string {
  return typeof at === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(at)
    && Number.isFinite(stamp(at))
    && localTime(stamp(at)).slice(0, at.length) === at
    && at >= firstMinute
}

export function earliestAction(state: AgendaState, appointment: Appointment) {
  const id = appointment.cita_id
  // La aceptación se registra en la cita cancelada, incluso en reemplazos sucesivos.
  const parent = id.endsWith('-R') ? state.recoveries[id.slice(0, -2)] : undefined
  let minimum = parent?.offers?.at(-1)?.respondedAt ?? firstMinute
  if (appointment.estado === 'llego' && appointment.fecha_hora > minimum) minimum = appointment.fecha_hora
  return state.events.reduce((latest, event) =>
    event.appointment === id && event.at > latest ? event.at : latest, minimum)
}

function offerNext(state: AgendaState, appointment: Appointment, recovery: Recovery, at: string) {
  const reserved = new Set<string>()
  for (const other of state.agenda) {
    const pending = state.recoveries[other.cita_id]?.offers.at(-1)
    if (pending?.reply === 'pending' && overlaps(other, appointment))
      reserved.add(pending.paciente_id)
  }
  const next = candidates(state, appointment, recovery.offers).find(person => !reserved.has(person.paciente_id))
  if (!next || stamp(at) >= stamp(appointment.fecha_hora)) {
    recovery.status = 'exhausted'
    event(state, appointment, at, 'Cupo sin reasignar', next ? 'La hora de la cita ya llegó.' : 'No quedan pacientes elegibles.')
    return
  }
  recovery.offers.push({ paciente_id: next.paciente_id, priority: next.prioridad, entered: next.fecha_ingreso, at, actor, reply: 'pending' })
  event(state, appointment, at, 'Oferta registrada', next.paciente_id)
}

export function cancel(state: AgendaState, id: string, at: string) {
  const appointment = state.agenda.find((row) => row.cita_id === id)
  if (!appointment || !routes[appointment.estado]?.includes('cancelada') || state.recoveries[id]) return false
  const closeAt = automaticCloseTime(appointment)
  if (!validTime(at) || at < earliestAction(state, appointment) || !closeAt || at >= closeAt) return false
  appointment.estado = 'cancelada'
  event(state, appointment, at, 'Cita cancelada', appointment.paciente_id)
  const eligible = stamp(appointment.fecha_hora) - stamp(at) >= 60 * minute
  const recovery: Recovery = { status: eligible ? 'open' : 'late', offers: [], at }
  state.recoveries[id] = recovery
  if (eligible) offerNext(state, appointment, recovery, at)
  return true
}

function discardOffer(state: AgendaState, appointment: Appointment, recovery: Recovery, at: string) {
  const offer = recovery.offers.at(-1)
  if (!offer) return
  Object.assign(offer, { reply: 'unavailable', respondedAt: at, answeredBy: actor })
  event(state, appointment, at, 'Oferta descartada', offer.paciente_id)
  offerNext(state, appointment, recovery, at)
}

export function respond(state: AgendaState, id: string, reply: Reply, at?: string) {
  const recovery = state.recoveries[id]
  const offer = recovery?.offers.at(-1)
  at ??= offer?.at
  if (recovery?.status !== 'open' || offer?.reply !== 'pending' || !['accepted', 'rejected', 'unanswered'].includes(reply)
      || !validTime(at) || stamp(at) < stamp(offer.at)) return false

  const original = state.agenda.find((row) => row.cita_id === id)
  if (!original) return false
  if (reply === 'accepted') {
    if (slotOccupied(state, original)) return false
    const eligible = candidates(state, original, recovery.offers.slice(0, -1))
      .some((person) => person.paciente_id === offer.paciente_id)
    if (!eligible || stamp(at) >= stamp(original.fecha_hora)) {
      discardOffer(state, original, recovery, at)
      return true
    }
  }

  Object.assign(offer, { reply, respondedAt: at, answeredBy: actor })
  const labels = { accepted: 'Oferta aceptada', rejected: 'Oferta rechazada', unanswered: 'Sin respuesta' }
  event(state, original, at, labels[reply], offer.paciente_id)
  if (reply !== 'accepted') {
    offerNext(state, original, recovery, at)
    return true
  }

  state.agenda.push({ ...original, cita_id: `${id}-R`, paciente_id: offer.paciente_id, estado: 'confirmada' })
  state.waiting = state.waiting.filter((person) => person.paciente_id !== offer.paciente_id
    || person.centro_id !== original.centro_id || person.especialidad_codigo !== original.especialidad_codigo)
  recovery.status = 'assigned'
  // Al aceptar, se elimina esta entrada y se bloquean los horarios superpuestos en todas las listas.
  for (const other of state.agenda) {
    const row = state.recoveries[other.cita_id]
    const pending = row?.offers.at(-1)
    if (pending?.reply === 'pending' && pending.paciente_id === offer.paciente_id
        && (sameQueue(other, original) || overlaps(other, original))) {
      discardOffer(state, other, row, pending.at > at ? pending.at : at)
    }
  }
  return true
}

export function transition(state: AgendaState, id: string, next: NextStatus, at: string) {
  const appointment = state.agenda.find((row) => row.cita_id === id)
  if (!appointment || !routes[appointment.estado]?.includes(next) || !validTime(at) || at < earliestAction(state, appointment)) return false
  if (next === 'cancelada') return cancel(state, id, at)
  const closeAt = automaticCloseTime(appointment)
  if (closeAt && at >= closeAt) return false
  if (next === 'no_asistio' && at < manualAbsenceStart(appointment)) return false
  return recordStatus(state, appointment, next, at)
}

function recordStatus(state: AgendaState, appointment: Appointment, next: NextStatus, at: string) {
  appointment.estado = next
  event(state, appointment, at, statusLabels[next], appointment.paciente_id)
  return true
}

export function configureClock(state: AgendaState, at: unknown, now = Date.now()) {
  if (!validTime(at) || at.length !== 16 || at > lastMinute) return false
  const current = state.clock && simulatedTime(state.clock, now).slice(0, 16)
  if ((current && at < current) || state.events.some(item => item.at.slice(0, 16) > at)) return false
  // Volver a aceptar el minuto actual no debe devolver el reloj al segundo cero.
  if (at !== current) state.clock = { at, startedAt: now }
  return advanceClock(state, now)
}

export function automaticCloseTime(row: Appointment) {
  if (!['agendada', 'confirmada'].includes(row.estado)) return null
  return localTime(end(row)).slice(0, 16)
}

export function advanceClock(state: AgendaState, now = Date.now()) {
  if (!state.clock) return false
  const at = simulatedTime(state.clock, now).slice(0, 16)
  const day = at.slice(0, 10)
  for (const row of state.agenda) {
    if (state.recoveries[row.cita_id]?.status === 'open' && row.fecha_hora <= at) {
      discardOffer(state, row, state.recoveries[row.cita_id], row.fecha_hora)
    }
    const closeAt = automaticCloseTime(row)
    if (!closeAt || closeAt > at) continue
    if (row.estado === 'agendada') {
      row.estado = 'cancelada'
      event(state, row, closeAt, 'Cita cancelada por falta de confirmación', row.paciente_id)
    } else if (row.estado === 'confirmada') {
      recordStatus(state, row, 'no_asistio', closeAt)
    }
  }
  state.clock.day = day
  return true
}

const actions = ['tick', 'clock', 'cancel', 'respond', 'transition'] as const satisfies readonly AgendaAction['action'][]

export const knownAction = (name: string) => actions.some(action => action === name)

function applyAction(state: AgendaState, input: AgendaAction, now: number) {
  if (input.action === 'tick') return Boolean(state.clock)
  if (input.action === 'clock') return configureClock(state, input.at, now)
  const at = state.clock ? simulatedTime(state.clock, now) : input.at
  switch (input.action) {
    case 'cancel': return cancel(state, input.id, at ?? reference)
    case 'respond': return respond(state, input.id, input.reply, at)
    case 'transition': return transition(state, input.id, input.status, at ?? reference)
  }
}

// Resolver vencimientos y operaciones con el mismo instante, incluso si la acción se rechaza.
export function processAgenda(state: AgendaState, input?: AgendaAction, now = Date.now()) {
  const previousDay = state.clock?.day
  const eventCount = state.events.length
  if (state.clock) advanceClock(state, now)
  let changed = previousDay !== state.clock?.day || eventCount !== state.events.length
  if (!input) return { changed, accepted: true }
  const accepted = applyAction(state, input, now)
  if (accepted && input.action !== 'tick') changed = true
  return { changed, accepted }
}
