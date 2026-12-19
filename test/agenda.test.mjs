import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { agendaReader, parseQuery } from '../src/lib/agenda-query.mjs'
import { absenceTime, reference, cancel, candidates, initialState, respond, risk, transition } from '../src/lib/agenda.mjs'

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)))
const data = read('../src/data/demo.json')
const examples = read('./ejemplos.json')
const original = (state, id) => state.agenda.find((row) => row.cita_id === id)

test('CA1: orden de prioridad y antigüedad, sin ofrecer a otro centro', () => {
  const state = initialState(data)
  const { CA1 } = examples
  const appointment = original(state, 'CIT-0068')
  const sampleIds = CA1.lista_espera.map((row) => row.paciente_id)
  const eligible = candidates(state, appointment).map((row) => row.paciente_id)
  assert.deepEqual(eligible.filter((id) => sampleIds.includes(id)), CA1.esperado_orden)
  assert.equal(eligible[0], examples.ejemplos_adicionales_con_los_archivos.cupo_cardiologia.esperado_primero)
  assert.ok(!eligible.includes('PAC-070'))
})

test('CA2: el rechazo registra y ofrece al siguiente, y aceptar conserva la cita original', () => {
  const state = initialState(data)
  const id = 'CIT-0068'
  assert.equal(cancel(state, id, '2026-12-17 08:55'), true)
  assert.equal(state.recoveries[id].offers.at(-1).paciente_id, examples.CA2.ofertas[0].paciente_id)
  assert.equal(respond(state, id, 'rejected'), true)
  assert.equal(state.recoveries[id].offers.length, examples.CA2.esperado_ofertas_registradas)
  assert.equal(state.recoveries[id].offers.at(-1).paciente_id, examples.CA2.esperado_siguiente)
  assert.equal(respond(state, id, 'accepted'), true)
  assert.equal(respond(state, id, 'accepted'), false)
  assert.equal(original(state, id).estado, 'cancelada')
  const replacement = original(state, id + '-R')
  assert.equal(replacement.estado, 'confirmada')
  assert.equal(replacement.fecha_hora, original(state, id).fecha_hora)
  assert.equal(replacement.paciente_id, examples.CA2.esperado_siguiente)
  assert.equal(state.waiting.some((row) => row.paciente_id === replacement.paciente_id), false)
  assert.equal(state.events.length, 5)
})

test('CA3: una cancelación a 30 minutos no genera ofertas; a 60 minutos sí', () => {
  const state = initialState(data)
  assert.equal(cancel(state, 'CIT-0068', examples.CA3.cancelada_en), true)
  assert.equal(state.recoveries['CIT-0068'].offers.length > 0, examples.CA3.esperado_cupo_liberado)
  const boundary = initialState(data)
  assert.equal(cancel(boundary, 'CIT-0068', '2026-12-17 09:00'), true)
  assert.equal(boundary.recoveries['CIT-0068'].status, 'open')
})

test('CA4: una cita atendida no puede pasar a no asistió', () => {
  const state = initialState(data)
  const appointment = state.agenda.find((row) => row.estado === examples.CA4.estado_actual)
  assert.equal(transition(state, appointment.cita_id, examples.CA4.intento, '2026-12-17 12:00'), false)
  assert.equal(appointment.estado, examples.CA4.estado_actual)
  assert.deepEqual(state.events, [])
})

test('CA5: dos inasistencias en 90 días activan la alerta de riesgo', () => {
  const item = examples.CA5
  assert.equal(risk(data.historial_asistencia, item.paciente_id, item.fecha_referencia), item.esperado_riesgo_inasistencia)
  assert.equal(risk(data.historial_asistencia, 'sin-historial', item.fecha_referencia), false)
  assert.equal(risk([
    { paciente_id: 'p', fecha: '2026-10-31', estado_final: 'no_asistio' },
    { paciente_id: 'p', fecha: '2026-10-02', estado_final: 'no_asistio' },
    { paciente_id: 'p', fecha: '2026-11-01', estado_final: 'cancelada' },
  ], 'p', '2026-12-31'), true)
  assert.equal(risk([
    { paciente_id: 'p', fecha: '2026-10-31', estado_final: 'no_asistio' },
    { paciente_id: 'p', fecha: '2026-10-01', estado_final: 'no_asistio' },
  ], 'p', '2026-12-31'), false)
})

test('Dermatología omite a la persona con otra cita en el mismo horario', () => {
  const expectation = examples.ejemplos_adicionales_con_los_archivos.cupo_dermatologia
  const state = initialState(data)
  const appointment = original(state, expectation.cita_id)
  const eligible = candidates(state, appointment)
  assert.equal(eligible[0].paciente_id, expectation.esperado_primero)
  assert.ok(!eligible.some((row) => row.paciente_id === 'PAC-060'))
})

test('R1/R2: respeta la secuencia, y no asistió no libera el cupo', () => {
  const state = initialState(data)
  const id = 'CIT-0049'
  const at = '2026-12-16 14:30'
  assert.equal(transition(state, id, 'llego', at), false)
  assert.equal(transition(state, id, 'confirmada', at), true)
  assert.equal(transition(state, id, 'no_asistio', '2026-12-16 13:59'), false)
  const noShow = structuredClone(state)
  assert.equal(transition(noShow, id, 'no_asistio', at), true)
  assert.equal(noShow.recoveries[id], undefined)
  assert.equal(transition(state, id, 'llego', at), true)
  assert.equal(transition(state, id, 'atendida', at), true)
  assert.equal(transition(state, id, 'cancelada', at), false)
})

test('R5/R6: registra una llamada sin respuesta y protege el box frente a cruces', () => {
  const state = initialState(data)
  const id = 'CIT-0068'
  assert.equal(cancel(state, id, '2026-12-17 08:55'), true)
  const at = '2026-12-17 08:58'
  assert.equal(respond(state, id, 'unanswered', at), true)
  assert.equal(state.recoveries[id].offers[0].respondedAt, at)
  assert.equal(state.recoveries[id].offers[1].at, at)
  assert.equal(state.recoveries[id].offers[1].paciente_id, 'PAC-014')
  state.agenda.push({ ...original(state, id), cita_id: 'otro', fecha_hora: '2026-12-17 09:45', estado: 'confirmada' })
  assert.equal(respond(state, id, 'accepted', at), false)
  assert.equal(state.recoveries[id].offers.at(-1).reply, 'pending')
  assert.equal(original(state, id + '-R'), undefined)
})

test('La inasistencia usa el término de la cita si la hora inicial de la demo es anterior', () => {
  for (const status of ['agendada', 'confirmada']) {
    const state = initialState(data)
    const row = original(state, 'CIT-0049')
    row.estado = status
    assert.equal(absenceTime(row, '2026-12-16 14:05'), '2026-12-16 14:05')
    assert.equal(transition(state, row.cita_id, 'no_asistio', row.fecha_hora), false)
    const at = absenceTime(row, reference)
    assert.equal(at, '2026-12-16 14:30')
    assert.equal(transition(state, row.cita_id, 'no_asistio', at), true)
    assert.equal(state.events[0].at, at)
    assert.deepEqual(state.recoveries, {})
  }
})

test('Gestión muestra solo ofertas abiertas y conserva el historial tras aceptar', () => {
  const state = initialState(data)
  const read = agendaReader(data)
  const view = () => read(state)(parseQuery(new URLSearchParams()))
  const id = 'CIT-0068'
  assert.ok(cancel(state, id, '2026-12-17 08:55'))
  assert.ok(cancel(state, 'CIT-0049', '2026-12-16 13:30'))
  assert.deepEqual(view().slots.map(row => row.cita_id), [id])
  assert.ok(respond(state, id, 'rejected'))
  assert.equal(view().slots.length, 1)
  assert.ok(cancel(state, 'CIT-0054', reference))
  assert.equal(view().slots.length, 2)
  assert.ok(respond(state, id, 'accepted'))
  assert.deepEqual(view().slots.map(row => row.cita_id), ['CIT-0054'])
  assert.ok(respond(state, 'CIT-0054', 'accepted'))
  assert.deepEqual(view().slots, [])
  assert.equal(view().state.recoveries[id].offers.at(-1).reply, 'accepted')
  assert.equal(original(state, id + '-R').estado, 'confirmada')
})

test('Dos cupos simultáneos ofrecen a pacientes distintos y respetan el orden al rechazar', () => {
  const state = initialState(data)
  const at = '2026-12-17 08:50'
  const first = 'CIT-0068'
  const second = 'CIT-0069'
  assert.ok(cancel(state, first, at))
  assert.ok(cancel(state, second, at))
  const pending = id => state.recoveries[id].offers.at(-1).paciente_id
  assert.equal(pending(first), 'PAC-022')
  assert.equal(pending(second), 'PAC-014')
  assert.ok(respond(state, first, 'rejected', at))
  assert.equal(pending(first), 'PAC-031')
  assert.ok(respond(state, second, 'accepted', at))
  assert.ok(respond(state, first, 'accepted', at))
})

test('La atención no puede preceder a la llegada y admite el mismo minuto', () => {
  const state = initialState(data)
  const id = 'CIT-0068'
  const at = '2026-12-17 10:05'
  assert.ok(transition(state, id, 'llego', at))
  const before = structuredClone(state)
  assert.equal(transition(state, id, 'atendida', '2026-12-17 09:45'), false)
  assert.deepEqual(state, before)
  assert.ok(transition(state, id, 'atendida', at))
})

test('Un reemplazo solo admite cambios desde su aceptación y conserva la hora de cada cambio', () => {
  const state = initialState(data)
  const id = 'CIT-0068'
  const at = '2026-12-17 08:55'
  assert.ok(cancel(state, id, '2026-12-17 08:50'))
  assert.ok(respond(state, id, 'accepted', at))
  const before = structuredClone(state)
  assert.equal(cancel(state, id + '-R', '2026-12-17 08:00'), false)
  assert.equal(transition(state, id + '-R', 'llego', reference), false)
  assert.deepEqual(state, before)
  assert.ok(cancel(state, id + '-R', at))
  assert.ok(respond(state, id + '-R', 'accepted', at))
  assert.equal(cancel(state, id + '-R-R', reference), false)
})

test('Aceptar en una sesión antigua descarta la oferta duplicada y avanza la lista', () => {
  const state = initialState(data)
  const at = '2026-12-17 08:50'
  assert.ok(cancel(state, 'CIT-0068', at))
  assert.ok(cancel(state, 'CIT-0069', at))
  const other = state.recoveries['CIT-0069']
  other.offers = structuredClone(state.recoveries['CIT-0068'].offers)
  assert.ok(respond(state, 'CIT-0068', 'accepted', '2026-12-17 08:55'))
  assert.deepEqual(other.offers.map(row => [row.paciente_id, row.reply]), [
    ['PAC-022', 'unavailable'], ['PAC-014', 'pending'],
  ])
  assert.equal(other.offers[1].at, '2026-12-17 08:55')
})
