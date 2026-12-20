import assert from 'node:assert/strict'
import test from 'node:test'
import data from '../src/data/demo.json' with { type: 'json' }
import { initialState } from '../src/lib/agenda.ts'
import { agendaReader } from '../src/lib/agenda-query.ts'
import { resourceQuery } from '../server/api/resources.ts'

const read = agendaReader(data)(initialState(data))
function get(params: string) {
  const query = resourceQuery('appointments', new URLSearchParams(params))
  assert.ok(query)
  return read(query)
}

test('Filter appointments before pagination and preserve the global report', () => {
  const range = 'desde=2026-12-16&hasta=2026-12-18&limit=20'
  const first = get(range)
  const second = get(range + '&page=2')
  assert.deepEqual(first.pagination.counts, { scheduled: 38, confirmed: 62, history: 53 })
  assert.equal(first.state.agenda.length, 20)
  assert.equal(second.state.agenda.length, 18)
  const rows = [...first.state.agenda, ...second.state.agenda]
  assert.equal(new Set(rows.map(row => row.cita_id)).size, 38)
  assert.equal(rows.at(-1)?.fecha_hora.slice(0, 10), '2026-12-18')
  const match = get(range + '&group=confirmed&patient=pac%20200&specialty=Cardiología')
  assert.ok(match.state.agenda.some(row => row.cita_id === 'CIT-0068'))
  assert.deepEqual(first.report, match.report)
  const empty = get('desde=2027-01-01&hasta=2027-01-30')
  assert.equal(empty.pagination.total, 0)
  assert.deepEqual(empty.state.agenda, [])
})

test('Include all dates in history by default and support custom ranges', () => {
  const history = get('group=history')
  assert.equal(history.pagination.desde, null)
  assert.equal(history.pagination.hasta, null)
  assert.equal(history.pagination.total, 53)
  assert.ok(history.state.agenda.every(row => ['cancelada', 'atendida', 'no_asistio'].includes(row.estado)))
  const next = get('group=history&desde=2026-12-17&hasta=2026-12-18')
  assert.ok(next.state.agenda.every(row => row.fecha_hora >= '2026-12-17'))
})

test('Reject invalid dates, reversed ranges and invalid pagination', () => {
  for (const query of [
    'desde=2026-02-30',
    'desde=2026-12-16&hasta=2026-12-15',
    'page=0',
    'limit=101',
    'limit=1.5',
    'group=x',
  ])
    assert.equal(resourceQuery('appointments', new URLSearchParams(query)), null, query)
})

test('Apply each date bound independently', () => {
  const before = get('hasta=2026-12-16')
  const after = get('desde=2026-12-17')
  assert.equal(before.pagination.total, 1)
  assert.equal(after.pagination.total, 37)
  assert.ok(after.state.agenda.every(row => row.fecha_hora >= '2026-12-17'))
})

test('CA5: query each day separately and flag PAC-052 on December 16', () => {
  let total = 0
  for (const day of ['2026-12-16', '2026-12-17', '2026-12-18']) {
    const { state, pagination } = get(`desde=${day}&hasta=${day}&limit=100`)
    assert.ok(state.agenda.length > 0)
    assert.ok(state.agenda.every(row => row.fecha_hora.startsWith(day)))
    if (day === '2026-12-16') assert.ok(state.agenda.find(row => row.paciente_id === 'PAC-052')?.risk)
    total += pagination.total
  }
  const all = get('')
  assert.equal(total, all.pagination.total)
})
