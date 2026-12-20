import assert from 'node:assert/strict'
import test from 'node:test'
import data from '../src/data/demo.json' with { type: 'json' }
import { advanceClock, cancel, configureClock, initialState, simulatedTime, transition } from '../src/lib/agenda.mjs'

test('R1: start at zero seconds, resume after suspension and stop on the last day', () => {
  const state = initialState(data)
  assert.equal(simulatedTime(state.clock), '2026-12-16 12:00:00')
  for (const at of ['2026-12-15 23:59', '2026-12-16 24:00', '2026-12-19 00:00', null]) {
    assert.equal(configureClock(state, at, 0), false)
  }
  assert.ok(configureClock(state, '2026-12-16 07:59', 500))
  const { clock } = JSON.parse(JSON.stringify(state))
  assert.equal(simulatedTime(clock, 500), '2026-12-16 07:59:00')
  assert.equal(simulatedTime(clock, 60_499), '2026-12-16 07:59:59')
  assert.equal(simulatedTime(clock, 60_500), '2026-12-16 08:00:00')
  assert.equal(simulatedTime(clock, 3 * 86_400_000), '2026-12-18 23:59:59')
  assert.equal(configureClock(state, '2026-12-16 07:59', 60_500), false)
  assert.deepEqual(state.clock, clock)
  assert.ok(transition(state, 'CIT-0049', 'confirmada', '2026-12-16 08:00'))
})

test('R1/R2: close previous days exactly once without releasing slots or changing arrivals', () => {
  const state = initialState(data)
  const scheduled = state.agenda.find(row => row.cita_id === 'CIT-0049')
  const confirmed = { ...scheduled, cita_id: 'confirmed', estado: 'confirmada' }
  const arrived = { ...scheduled, cita_id: 'arrived', estado: 'llego' }
  const tomorrow = { ...scheduled, cita_id: 'tomorrow', fecha_hora: '2026-12-17 09:00' }
  state.agenda = [scheduled, confirmed, arrived, tomorrow]
  assert.ok(configureClock(state, '2026-12-16 23:59', 0))
  assert.ok(advanceClock(state, 59_999))
  assert.equal(state.events.length, 0)
  assert.ok(advanceClock(state, 60_000))
  assert.ok(advanceClock(state, 90_000))
  assert.deepEqual(state.agenda.map(row => row.estado), ['cancelada', 'no_asistio', 'llego', 'agendada'])
  assert.equal(state.events.length, 2)
  assert.equal(state.events.find(item => item.appointment === 'confirmed').at, '2026-12-16 14:30')
  assert.deepEqual(state.recoveries, {})
})

test('R2/R5: expire pending offers at the start and retain their history', () => {
  const state = initialState(data)
  assert.ok(configureClock(state, '2026-12-17 09:00', 0))
  assert.ok(cancel(state, 'CIT-0068', '2026-12-17 09:00'))
  const recovery = state.recoveries['CIT-0068']
  assert.ok(advanceClock(state, 3_599_999))
  assert.equal(recovery.status, 'open')
  assert.ok(advanceClock(state, 3_600_000))
  assert.equal(recovery.status, 'exhausted')
  assert.equal(recovery.offers.length, 1)
  assert.equal(recovery.offers[0].reply, 'unavailable')
  assert.equal(recovery.offers[0].respondedAt, '2026-12-17 10:00')
  const late = initialState(data)
  assert.ok(cancel(late, 'CIT-0068', '2026-12-17 09:01'))
  assert.equal(late.recoveries['CIT-0068'].status, 'late')
})

test('R1/R2: allow care at the start and no-shows at the end', () => {
  const state = initialState(data)
  const id = 'CIT-0068'
  const missed = structuredClone(state)
  assert.ok(transition(state, id, 'llego', '2026-12-17 09:50'))
  assert.equal(transition(state, id, 'atendida', '2026-12-17 09:59'), false)
  assert.ok(transition(state, id, 'atendida', '2026-12-17 10:00'))
  assert.equal(transition(missed, id, 'no_asistio', '2026-12-17 10:29'), false)
  assert.ok(transition(missed, id, 'no_asistio', '2026-12-17 10:30'))
  assert.equal(missed.events[0].at, '2026-12-17 10:30')
})
