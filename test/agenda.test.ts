import assert from 'node:assert/strict'
import type { AgendaState } from '../src/lib/agenda-types.ts'
import data from '../src/data/demo.json' with { type: 'json' }
import examples from './ejemplos.json' with { type: 'json' }
import test from 'node:test'
import { agendaReader, parseQuery } from '../src/lib/agenda-query.ts'
import {
  manualAbsenceStart,
  reference,
  cancel,
  candidates,
  initialState,
  respond,
  risk,
  transition,
} from '../src/lib/agenda.ts'

function original(state: AgendaState, id: string) {
  const row = state.agenda.find(row => row.cita_id === id)
  assert.ok(row, id)
  return row
}

test('CA1: order by priority and waiting time within the same center', () => {
  const state = initialState(data)
  const { CA1 } = examples
  const appointment = original(state, 'CIT-0068')
  const sampleIds = CA1.lista_espera.map(row => row.paciente_id)
  const eligible = candidates(state, appointment).map(row => row.paciente_id)
  assert.deepEqual(
    eligible.filter(id => sampleIds.includes(id)),
    CA1.esperado_orden,
  )
  assert.equal(eligible[0], examples.ejemplos_adicionales_con_los_archivos.cupo_cardiologia.esperado_primero)
  assert.ok(!eligible.includes('PAC-070'))
})

test('CA2: record rejection, advance the queue and preserve the original appointment on acceptance', () => {
  const state = initialState(data)
  const id = 'CIT-0068'
  assert.equal(cancel(state, id, '2026-12-17 08:55'), true)
  assert.equal(state.recoveries[id].offers.at(-1)?.paciente_id, examples.CA2.ofertas[0].paciente_id)
  assert.equal(respond(state, id, 'rejected'), true)
  assert.equal(state.recoveries[id].offers.length, examples.CA2.esperado_ofertas_registradas)
  assert.equal(state.recoveries[id].offers.at(-1)?.paciente_id, examples.CA2.esperado_siguiente)
  assert.equal(respond(state, id, 'accepted'), true)
  assert.equal(respond(state, id, 'accepted'), false)
  assert.equal(original(state, id).estado, 'cancelada')
  const replacement = original(state, id + '-R')
  assert.equal(replacement.estado, 'confirmada')
  assert.equal(replacement.fecha_hora, original(state, id).fecha_hora)
  assert.equal(replacement.paciente_id, examples.CA2.esperado_siguiente)
  assert.equal(
    state.waiting.some(row => row.paciente_id === replacement.paciente_id),
    false,
  )
  assert.equal(state.events.length, 5)
})

test('CA3: release a slot with 60 minutes of notice but not with 30', () => {
  const state = initialState(data)
  assert.equal(cancel(state, 'CIT-0068', examples.CA3.cancelada_en), true)
  assert.equal(state.recoveries['CIT-0068'].offers.length > 0, examples.CA3.esperado_cupo_liberado)
  const boundary = initialState(data)
  assert.equal(cancel(boundary, 'CIT-0068', '2026-12-17 09:00'), true)
  assert.equal(boundary.recoveries['CIT-0068'].status, 'open')
})

test('CA4: prevent marking an attended appointment as a no-show', () => {
  const state = initialState(data)
  const appointment = state.agenda.find(row => row.estado === examples.CA4.estado_actual)
  assert.ok(appointment)
  assert.equal(examples.CA4.intento, 'no_asistio')
  assert.equal(transition(state, appointment.cita_id, examples.CA4.intento, '2026-12-17 12:00'), false)
  assert.equal(appointment.estado, examples.CA4.estado_actual)
  assert.deepEqual(state.events, [])
})

test('CA5/R7: flag two no-shows within 90 days', () => {
  const item = examples.CA5
  assert.equal(
    risk(data.historial_asistencia, item.paciente_id, item.fecha_referencia),
    item.esperado_riesgo_inasistencia,
  )
  assert.equal(risk(data.historial_asistencia, 'sin-historial', item.fecha_referencia), false)
  assert.equal(
    risk(
      [
        { paciente_id: 'p', fecha: '2026-10-31', estado_final: 'no_asistio' },
        { paciente_id: 'p', fecha: '2026-10-02', estado_final: 'no_asistio' },
        { paciente_id: 'p', fecha: '2026-11-01', estado_final: 'cancelada' },
      ],
      'p',
      '2026-12-31',
    ),
    true,
  )
  assert.equal(
    risk(
      [
        { paciente_id: 'p', fecha: '2026-10-31', estado_final: 'no_asistio' },
        { paciente_id: 'p', fecha: '2026-10-01', estado_final: 'no_asistio' },
      ],
      'p',
      '2026-12-31',
    ),
    false,
  )
})

test('R4: skip the dermatology candidate with a conflicting appointment', () => {
  const expectation = examples.ejemplos_adicionales_con_los_archivos.cupo_dermatologia
  const state = initialState(data)
  const appointment = original(state, expectation.cita_id)
  const eligible = candidates(state, appointment)
  assert.equal(eligible[0].paciente_id, expectation.esperado_primero)
  assert.ok(!eligible.some(row => row.paciente_id === 'PAC-060'))
})

test('R1/R2: enforce transitions and keep no-show slots closed', () => {
  const state = initialState(data)
  const id = 'CIT-0049'
  const at = '2026-12-16 14:29'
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

test('R5/R6: record unanswered calls and prevent room conflicts', () => {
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
  assert.equal(state.recoveries[id].offers.at(-1)?.reply, 'pending')
  assert.equal(
    state.agenda.find(row => row.cita_id === id + '-R'),
    undefined,
  )
})

test('R2: allow manual no-shows strictly between the start and end', () => {
  for (const status of ['agendada', 'confirmada'] as const) {
    const state = initialState(data)
    const row = original(state, 'CIT-0049')
    row.estado = status
    for (const time of ['13:59', '14:00', '14:30', '15:00']) {
      assert.equal(transition(state, row.cita_id, 'no_asistio', '2026-12-16 ' + time), false)
    }
    const at = manualAbsenceStart(row)
    assert.equal(at, '2026-12-16 14:01')
    assert.ok(transition(state, row.cita_id, 'no_asistio', at))
    assert.equal(state.events[0].at, at)
    assert.deepEqual(state.recoveries, {})
  }
})

test('R5: show only open offers and preserve history after acceptance', () => {
  const state = initialState(data)
  const read = agendaReader(data)
  const view = () => read(state)(parseQuery(new URLSearchParams())!)
  const id = 'CIT-0068'
  assert.ok(cancel(state, id, '2026-12-17 08:55'))
  assert.ok(cancel(state, 'CIT-0049', '2026-12-16 13:30'))
  assert.deepEqual(
    view().slots.map(row => row.cita_id),
    [id],
  )
  assert.ok(respond(state, id, 'rejected'))
  assert.equal(view().slots.length, 1)
  assert.ok(cancel(state, 'CIT-0054', reference))
  assert.equal(view().slots.length, 2)
  assert.ok(respond(state, id, 'accepted'))
  assert.deepEqual(
    view().slots.map(row => row.cita_id),
    ['CIT-0054'],
  )
  assert.ok(respond(state, 'CIT-0054', 'accepted'))
  assert.deepEqual(view().slots, [])
  assert.equal(view().state.recoveries[id].offers.at(-1)?.reply, 'accepted')
  assert.equal(original(state, id + '-R').estado, 'confirmada')
})

test('R3/R4: offer simultaneous slots to different patients and respect priority after rejection', () => {
  const state = initialState(data)
  const at = '2026-12-17 08:50'
  const first = 'CIT-0068'
  const second = 'CIT-0069'
  assert.ok(cancel(state, first, at))
  assert.ok(cancel(state, second, at))
  const pending = (id: string) => state.recoveries[id].offers.at(-1)?.paciente_id
  assert.equal(pending(first), 'PAC-022')
  assert.equal(pending(second), 'PAC-014')
  assert.ok(respond(state, first, 'rejected', at))
  assert.equal(pending(first), 'PAC-031')
  assert.ok(respond(state, second, 'accepted', at))
  assert.ok(respond(state, first, 'accepted', at))
})

test('R1: allow attendance at arrival time but never before it', () => {
  const state = initialState(data)
  const id = 'CIT-0068'
  const at = '2026-12-17 10:05'
  assert.ok(transition(state, id, 'llego', at))
  const before = structuredClone(state)
  assert.equal(transition(state, id, 'atendida', '2026-12-17 09:45'), false)
  assert.deepEqual(state, before)
  assert.ok(transition(state, id, 'atendida', at))
})

test('R1: enforce chronological changes from replacement acceptance onward', () => {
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

test('R5: discard duplicate legacy offers and advance the queue on acceptance', () => {
  const state = initialState(data)
  const at = '2026-12-17 08:50'
  assert.ok(cancel(state, 'CIT-0068', at))
  assert.ok(cancel(state, 'CIT-0069', at))
  const other = state.recoveries['CIT-0069']
  other.offers = structuredClone(state.recoveries['CIT-0068'].offers)
  assert.ok(respond(state, 'CIT-0068', 'accepted', '2026-12-17 08:55'))
  assert.deepEqual(
    other.offers.map(row => [row.paciente_id, row.reply]),
    [
      ['PAC-022', 'unavailable'],
      ['PAC-014', 'pending'],
    ],
  )
  assert.equal(other.offers[1].at, '2026-12-17 08:55')
})

test('R4: allow early arrival for PAC-060 but prevent early attendance and overlapping offers', () => {
  const state = initialState(data)
  const id = 'CIT-0086'
  assert.ok(transition(state, id, 'llego', '2026-12-17 09:30'))
  const before = structuredClone(state)
  assert.equal(transition(state, id, 'atendida', '2026-12-17 10:59'), false)
  assert.deepEqual(state, before)
  assert.ok(cancel(state, 'CIT-0088', '2026-12-17 09:40'))
  assert.equal(state.recoveries['CIT-0088'].offers[0].paciente_id, 'PAC-061')
  assert.ok(transition(state, id, 'atendida', '2026-12-17 11:00'))
})

test('R4: recorded attendance blocks partial overlaps but allows adjacent appointments', () => {
  const state = initialState(data)
  const other = original(state, 'CIT-0086')
  other.estado = 'atendida'
  other.duracion_min = 45
  const slot = original(state, 'CIT-0088')
  const eligible = () => candidates(state, slot).some(row => row.paciente_id === 'PAC-060')
  assert.equal(eligible(), false)
  slot.fecha_hora = '2026-12-17 11:44'
  assert.equal(eligible(), false)
  slot.fecha_hora = '2026-12-17 11:45'
  assert.equal(eligible(), true)
})

test('R3/R5: accepting one slot withdraws the other offer and advances its queue', () => {
  const state = initialState(data)
  const at = '2026-12-17 08:30'
  const replyAt = '2026-12-17 08:45'
  for (const id of ['CIT-0068', 'CIT-0084']) {
    assert.ok(cancel(state, id, at))
    assert.equal(state.recoveries[id].offers[0].paciente_id, 'PAC-022')
  }
  assert.ok(respond(state, 'CIT-0084', 'accepted', replyAt))
  const { offers } = state.recoveries['CIT-0068']
  assert.deepEqual(
    offers.map(row => [row.paciente_id, row.reply, row.at]),
    [
      ['PAC-022', 'unavailable', at],
      ['PAC-014', 'pending', replyAt],
    ],
  )
  assert.equal(offers[0].respondedAt, replyAt)
  assert.equal(original(state, 'CIT-0084-R').paciente_id, 'PAC-022')
  assert.ok(respond(state, 'CIT-0068', 'accepted', replyAt))
  assert.equal(original(state, 'CIT-0068-R').paciente_id, 'PAC-014')
})

test('R5: rejecting or missing a call preserves the independent offer', () => {
  for (const reply of ['rejected', 'unanswered'] as const) {
    const state = initialState(data)
    for (const id of ['CIT-0068', 'CIT-0084']) assert.ok(cancel(state, id, reference))
    assert.ok(respond(state, 'CIT-0068', reply))
    assert.equal(state.recoveries['CIT-0068'].offers[1].paciente_id, 'PAC-014')
    assert.ok(respond(state, 'CIT-0084', 'accepted'))
    assert.equal(original(state, 'CIT-0084-R').paciente_id, 'PAC-022')
  }
})

test('Daily agenda filters leave pending offers and management metrics global', () => {
  const state = initialState(data)
  assert.ok(cancel(state, 'CIT-0068', '2026-12-17 08:55'))
  const query = agendaReader(data)(state)
  const all = query(parseQuery(new URLSearchParams())!)
  for (const group of ['scheduled', 'confirmed', 'history']) {
    const day = '2026-12-16'
    const view = query(parseQuery(new URLSearchParams({ desde: day, hasta: day, group }))!)
    assert.ok(view.state.agenda.every(row => row.fecha_hora.startsWith(day)))
    assert.deepEqual(
      view.slots.map(row => row.cita_id),
      ['CIT-0068'],
    )
    assert.deepEqual(view.report, all.report)
  }
})
