import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { cancel, candidates, initialState, respond, risk, scenarios, transition } from '../src/lib/agenda.mjs'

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
  assert.equal(cancel(state, id, scenarios[id].early), true)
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
  assert.equal(cancel(state, id, scenarios[id].early), true)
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
