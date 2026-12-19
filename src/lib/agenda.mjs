export const reference = '2026-12-16 12:00'
export const priority = { Alta: 0, Media: 1, Baja: 2 }
const occupiesTime = (row) => !['cancelada', 'no_asistio'].includes(row.estado)
const actor = 'Secretaria'
export const routes = { agendada: ['confirmada', 'cancelada', 'no_asistio'], confirmada: ['llego', 'cancelada', 'no_asistio'], llego: ['atendida'] }
export const statusLabels = {
  agendada: 'Agendada', confirmada: 'Confirmada', llego: 'Llegó',
  atendida: 'Atendida', cancelada: 'Cancelada', no_asistio: 'No asistió',
}
export const waitingOrder = (a, b) => priority[a.prioridad] - priority[b.prioridad]
  || a.fecha_ingreso.localeCompare(b.fecha_ingreso) || a.paciente_id.localeCompare(b.paciente_id)
const minute = 60_000
// Usar UTC solo para calcular diferencias entre las horas locales de la simulación.
export const stamp = (value) => Date.parse(value.replace(' ', 'T') + (value.length === 10 ? 'T00:00Z' : 'Z'))
const end = (appointment) => stamp(appointment.fecha_hora) + appointment.duracion_min * minute

export function absenceTime(appointment, selected) {
  if (selected !== reference || selected > appointment.fecha_hora) return selected
  return new Date(end(appointment)).toISOString().slice(0, 16).replace('T', ' ')
}

export function initialState(data) {
  return { agenda: structuredClone(data.agenda), waiting: structuredClone(data.lista_espera), recoveries: {}, events: [] }
}

const overlaps = (a, b) => stamp(a.fecha_hora) < end(b) && stamp(b.fecha_hora) < end(a)
const sameQueue = (a, b) => a.centro_id === b.centro_id && a.especialidad_codigo === b.especialidad_codigo

export function candidates(state, appointment, offers = []) {
  return state.waiting.filter((person) =>
    sameQueue(person, appointment)
    && !offers.some((offer) => offer.paciente_id === person.paciente_id)
    && !state.agenda.some((other) => person.paciente_id === other.paciente_id
      && occupiesTime(other) && overlaps(other, appointment))
  ).sort(waitingOrder)
}

export function absenceCounts(history, at = reference) {
  const start = new Date(stamp(at) - 90 * 24 * 60 * minute).toISOString().slice(0, 10)
  const counts = new Map()
  for (const { paciente_id, estado_final, fecha } of history) {
    if (estado_final === 'no_asistio' && fecha >= start && fecha <= at.slice(0, 10))
      counts.set(paciente_id, (counts.get(paciente_id) || 0) + 1)
  }
  return counts
}

export function absenceCount(history, patient, at) {
  return absenceCounts(history, at).get(patient) || 0
}

export const risk = (history, patient, at) => absenceCount(history, patient, at) >= 2

const event = (state, appointment, at, label, detail) =>
  state.events.unshift({ appointment: appointment.cita_id, at, label, detail, actor })

export function slotOccupied(state, appointment) {
  return state.agenda.some((other) => other.cita_id !== appointment.cita_id
    && other.centro_id === appointment.centro_id && other.box === appointment.box
    && occupiesTime(other)
    && overlaps(other, appointment))
}

function validTime(at) {
  return typeof at === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(at)
    && Number.isFinite(stamp(at))
    && new Date(stamp(at)).toISOString().slice(0, 16).replace('T', ' ') === at
    && stamp(at) >= stamp(reference)
}

export function earliestAction(state, appointment) {
  const id = appointment.cita_id
  // La aceptación se registra en la cita cancelada, incluso en reemplazos sucesivos.
  const parent = id.endsWith('-R') && state.recoveries[id.slice(0, -2)]
  let minimum = parent?.offers?.at(-1)?.respondedAt ?? reference
  if (appointment.estado === 'llego' && appointment.fecha_hora > minimum) minimum = appointment.fecha_hora
  return state.events.reduce((latest, event) =>
    event.appointment === id && event.at > latest ? event.at : latest, minimum)
}

function offerNext(state, appointment, recovery, at) {
  const reserved = new Set()
  for (const other of state.agenda) {
    const pending = state.recoveries[other.cita_id]?.offers.at(-1)
    if (pending?.reply === 'pending' && (sameQueue(other, appointment) || overlaps(other, appointment)))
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

export function cancel(state, id, at) {
  const appointment = state.agenda.find((row) => row.cita_id === id)
  if (!appointment || !routes[appointment.estado]?.includes('cancelada') || state.recoveries[id]
      || !validTime(at) || at < earliestAction(state, appointment)) {
    return false
  }
  appointment.estado = 'cancelada'
  event(state, appointment, at, 'Cita cancelada', appointment.paciente_id)
  const eligible = stamp(appointment.fecha_hora) - stamp(at) >= 60 * minute
  const recovery = { status: eligible ? 'open' : 'late', offers: [], at }
  state.recoveries[id] = recovery
  if (eligible) offerNext(state, appointment, recovery, at)
  return true
}

function discardOffer(state, appointment, recovery, at) {
  const offer = recovery.offers.at(-1)
  Object.assign(offer, { reply: 'unavailable', respondedAt: at, answeredBy: actor })
  event(state, appointment, at, 'Oferta descartada', offer.paciente_id)
  offerNext(state, appointment, recovery, at)
}

export function respond(state, id, reply, at) {
  const recovery = state.recoveries[id]
  const offer = recovery?.offers.at(-1)
  at ??= offer?.at
  if (recovery?.status !== 'open' || offer?.reply !== 'pending' || !['accepted', 'rejected', 'unanswered'].includes(reply)
      || !validTime(at) || stamp(at) < stamp(offer.at)) return false

  const original = state.agenda.find((row) => row.cita_id === id)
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
  // Las sesiones anteriores a la reserva de ofertas pendientes pueden contener duplicados.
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

export function transition(state, id, next, at) {
  const appointment = state.agenda.find((row) => row.cita_id === id)
  if (!routes[appointment?.estado]?.includes(next) || !validTime(at) || at < earliestAction(state, appointment)) return false
  if (next === 'cancelada') return cancel(state, id, at)
  if (next === 'no_asistio' && stamp(at) <= stamp(appointment.fecha_hora)) return false
  appointment.estado = next
  event(state, appointment, at, statusLabels[next], appointment.paciente_id)
  return true
}
