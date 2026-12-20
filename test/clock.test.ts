import type { Appointment, AgendaState } from '../src/lib/agenda-types.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import data from '../src/data/demo.json' with { type: 'json' }
import { needsClockRefresh } from '../src/lib/simulation-time.ts'
import { agendaReader, parseQuery } from '../src/lib/agenda-query.ts'
import { advanceClock, cancel, configureClock, initialState, simulatedTime, transition } from '../src/lib/agenda.ts'

test('R1: start at zero seconds, resume after suspension and stop on the last day', () => {
  const state = initialState(data)
  assert.equal(simulatedTime(state.clock, 0), '2026-12-16 12:00:00')
  for (const at of ['2026-12-15 23:59', '2026-12-16 24:00', '2026-12-19 00:00', null]) {
    assert.equal(configureClock(state, at, 0), false)
  }
  assert.ok(configureClock(state, '2026-12-16 07:59', 500))
  const { clock }: AgendaState = JSON.parse(JSON.stringify(state))
  assert.equal(simulatedTime(clock, 500), '2026-12-16 07:59:00')
  assert.equal(simulatedTime(clock, 60_499), '2026-12-16 07:59:59')
  assert.equal(simulatedTime(clock, 60_500), '2026-12-16 08:00:00')
  assert.equal(simulatedTime(clock, 3 * 86_400_000), '2026-12-18 23:59:59')
  assert.equal(configureClock(state, '2026-12-16 07:59', 60_500), false)
  assert.deepEqual(state.clock, clock)
  assert.ok(transition(state, 'CIT-0049', 'confirmada', '2026-12-16 08:00'))
})

test('R1/R2: close elapsed appointments exactly once without releasing slots or changing arrivals', () => {
  const state = initialState(data)
  const scheduled = state.agenda.find(row => row.cita_id === 'CIT-0049')
  assert.ok(scheduled)
  const confirmed: Appointment = { ...scheduled, cita_id: 'confirmed', estado: 'confirmada' }
  const arrived: Appointment = { ...scheduled, cita_id: 'arrived', estado: 'llego' }
  const tomorrow = { ...scheduled, cita_id: 'tomorrow', fecha_hora: '2026-12-17 09:00' }
  state.agenda = [scheduled, confirmed, arrived, tomorrow]
  assert.ok(configureClock(state, '2026-12-16 14:29', 0))
  assert.ok(advanceClock(state, 59_999))
  assert.equal(state.events.length, 0)
  assert.ok(advanceClock(state, 60_000))
  assert.ok(advanceClock(state, 90_000))
  assert.deepEqual(
    state.agenda.map(row => row.estado),
    ['cancelada', 'no_asistio', 'llego', 'agendada'],
  )
  assert.equal(state.events.length, 2)
  assert.equal(state.events.find(item => item.appointment === 'confirmed')?.at, '2026-12-16 14:30')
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

test('R1/R2: allow care at the start and manual no-shows through the last minute', () => {
  const state = initialState(data)
  const id = 'CIT-0068'
  const missed = structuredClone(state)
  assert.ok(transition(state, id, 'llego', '2026-12-17 09:50'))
  assert.equal(transition(state, id, 'atendida', '2026-12-17 09:59'), false)
  assert.ok(transition(state, id, 'atendida', '2026-12-17 10:00'))
  assert.ok(transition(missed, id, 'no_asistio', '2026-12-17 10:29'))
  assert.equal(missed.events[0].at, '2026-12-17 10:29')
})

test('R1/R2: schedule closures outside the visible day and preserve manual no-shows', () => {
  const state = initialState(data)
  const query = parseQuery(new URLSearchParams('desde=2026-12-18&limit=1'))!
  const snapshot = agendaReader(data)
  assert.ok(configureClock(state, '2026-12-16 14:29', 0))
  assert.equal(snapshot(state)(query).nextCloseAt, '2026-12-16 14:30')
  assert.ok(transition(state, 'CIT-0049', 'no_asistio', '2026-12-16 14:29'))
  assert.ok(advanceClock(state, 60_000))
  assert.equal(state.events.length, 1)
  assert.equal(state.agenda.find(row => row.cita_id === 'CIT-0049')?.estado, 'no_asistio')
  assert.equal(snapshot(state)(query).nextCloseAt, '2026-12-16 15:00')
})

test('R1/R2: move all three afternoon appointments to history at 16:00 on December 16', () => {
  const state = initialState(data)
  assert.ok(configureClock(state, '2026-12-16 16:00', 0))
  const view = agendaReader(data)(state)(
    parseQuery(new URLSearchParams('group=history&desde=2026-12-16&hasta=2026-12-16'))!,
  )
  assert.equal(view.pagination.counts.scheduled, 0)
  assert.equal(view.pagination.counts.confirmed, 0)
  for (const [id, status, at] of [
    ['CIT-0049', 'cancelada', '14:30'],
    ['CIT-0050', 'no_asistio', '15:00'],
    ['CIT-0051', 'no_asistio', '15:30'],
  ]) {
    assert.equal(view.state.agenda.find(row => row.cita_id === id)?.estado, status)
    assert.equal(state.events.find(item => item.appointment === id)?.at, '2026-12-16 ' + at)
  }
  assert.deepEqual(state.recoveries, {})
})

test('R1/R2: open manual registration at 09:31 and close outstanding appointments at 10:00', () => {
  const state = initialState(data)
  const status = (id: string) => state.agenda.find(row => row.cita_id === id)?.estado
  assert.ok(configureClock(state, '2026-12-17 09:30', 0))
  assert.equal(transition(state, 'CIT-0060', 'no_asistio', '2026-12-17 09:30'), false)
  assert.ok(transition(state, 'CIT-0060', 'no_asistio', '2026-12-17 09:31'))
  assert.ok(advanceClock(state, 1_799_999))
  assert.equal(status('CIT-0061'), 'agendada')
  assert.equal(status('CIT-0062'), 'confirmada')
  assert.ok(advanceClock(state, 1_800_000))
  assert.equal(status('CIT-0061'), 'cancelada')
  assert.equal(status('CIT-0062'), 'no_asistio')
  for (const [id, time] of [
    ['CIT-0060', '09:31'],
    ['CIT-0061', '10:00'],
    ['CIT-0062', '10:00'],
  ]) {
    assert.deepEqual(
      state.events.filter(item => item.appointment === id).map(item => item.at),
      ['2026-12-17 ' + time],
    )
    assert.equal(state.recoveries[id], undefined)
  }
})

test('R1/R5: local seconds trigger synchronization only at a deadline or a day boundary', () => {
  const clock = { at: '2026-12-17 09:30', startedAt: 0 }
  const deadline = '2026-12-17 10:00'
  assert.equal(needsClockRefresh(null, deadline, '2026-12-17 10:00:00'), false)
  for (const elapsed of [0, 60_000, 1_799_999]) {
    assert.equal(needsClockRefresh(clock, deadline, simulatedTime(clock, elapsed)), false)
  }
  assert.equal(needsClockRefresh(clock, deadline, simulatedTime(clock, 1_800_000)), true)
  assert.equal(needsClockRefresh(clock, null, '2026-12-18 00:00:00'), true)
  assert.equal(needsClockRefresh({ ...clock, day: '2026-12-18' }, null, '2026-12-18 00:00:00'), false)
})
