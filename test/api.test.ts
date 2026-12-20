import type { AgendaResponse } from '../src/lib/agenda-query.ts'
import type { AgendaRequest, NextStatus } from '../src/lib/agenda-types.ts'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { agendaAPI, handleAgenda } from '../server/agenda-api.ts'
import { fileStore } from '../server/store.ts'

test('R5: persist offers and reject deletion and stale concurrent changes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cupo-api-'))
  try {
    const api = agendaAPI(fileStore(directory))
    const request = (method: string, workspace?: string | null, payload?: AgendaRequest) =>
      new Request('http://localhost/api/agenda' + (workspace ? '?workspace=' + workspace : ''), {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: payload ? JSON.stringify(payload) : undefined,
      })
    const initial = await api(request('GET'))
    const { state: first, pagination }: AgendaResponse = await initial.json()
    assert.equal(pagination.desde, null)
    assert.equal(pagination.hasta, null)
    assert.equal(first.agenda.length, 20)
    assert.deepEqual(pagination.counts, { scheduled: 38, confirmed: 62, history: 53 })
    assert.equal(first.agenda[0].paciente_id, 'PAC-052')
    assert.equal(first.agenda[0].risk, true)
    const base = { id: 'CIT-0068' }
    const opened = await api(request('POST', null, { ...base, action: 'cancel', at: '2026-12-17 08:55', version: 0 }))
    assert.equal(opened.status, 200)
    const { workspace, version }: AgendaResponse = await opened.json()
    const input: AgendaRequest = { ...base, action: 'respond', reply: 'unanswered', at: '2026-12-17 09:00', version }
    const results = await Promise.all([api(request('POST', workspace, input)), api(request('POST', workspace, input))])
    assert.deepEqual(results.map(response => response.status).sort(), [200, 409])
    assert.equal((await api(request('DELETE', workspace))).status, 405)
    const resumed = await agendaAPI(fileStore(directory))(request('GET', workspace))
    const { state }: AgendaResponse = await resumed.json()
    assert.equal(state.events[0].actor, 'Secretaria')
    assert.equal(state.recoveries['CIT-0068'].offers[0].answeredBy, 'Secretaria')
    assert.equal(state.recoveries['CIT-0068'].offers.length, 2)
    assert.equal(state.recoveries['CIT-0068'].offers[0].reply, 'unanswered')
    assert.equal(state.recoveries['CIT-0068'].offers[1].paciente_id, 'PAC-014')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

const read = agendaAPI(null)
const get = (query: string) => read(new Request('http://localhost/api/agenda?' + query))

test('Filter appointments before pagination and preserve the global report', async () => {
  const range = 'desde=2026-12-16&hasta=2026-12-18&limit=20'
  const first: AgendaResponse = await (await get(range)).json()
  const second: AgendaResponse = await (await get(range + '&page=2')).json()
  assert.deepEqual(first.pagination.counts, { scheduled: 38, confirmed: 62, history: 53 })
  assert.equal(first.state.agenda.length, 20)
  assert.equal(second.state.agenda.length, 18)
  const rows = [...first.state.agenda, ...second.state.agenda]
  assert.equal(new Set(rows.map(row => row.cita_id)).size, 38)
  assert.equal(rows.at(-1)?.fecha_hora.slice(0, 10), '2026-12-18')
  const match: AgendaResponse = await (
    await get(range + '&group=confirmed&patient=pac%20200&specialty=Cardiología')
  ).json()
  assert.ok(match.state.agenda.some(row => row.cita_id === 'CIT-0068'))
  assert.deepEqual(first.report, match.report)
  const empty: AgendaResponse = await (await get('desde=2027-01-01&hasta=2027-01-30')).json()
  assert.equal(empty.pagination.total, 0)
  assert.deepEqual(empty.state.agenda, [])
})

test('Include all dates in history by default and support custom ranges', async () => {
  const history: AgendaResponse = await (await get('group=history')).json()
  assert.equal(history.pagination.desde, null)
  assert.equal(history.pagination.hasta, null)
  assert.equal(history.pagination.total, 53)
  assert.ok(history.state.agenda.every(row => ['cancelada', 'atendida', 'no_asistio'].includes(row.estado)))
  const next: AgendaResponse = await (await get('group=history&desde=2026-12-17&hasta=2026-12-18')).json()
  assert.ok(next.state.agenda.every(row => row.fecha_hora >= '2026-12-17'))
})

test('Reject invalid dates, reversed ranges and invalid pagination', async () => {
  for (const query of [
    'desde=2026-02-30',
    'desde=2026-12-16&hasta=2026-12-15',
    'page=0',
    'limit=101',
    'limit=1.5',
    'group=x',
  ])
    assert.equal((await get(query)).status, 400, query)
})

test('Apply each date bound independently', async () => {
  const before: AgendaResponse = await (await get('hasta=2026-12-16')).json()
  const after: AgendaResponse = await (await get('desde=2026-12-17')).json()
  assert.equal(before.pagination.total, 1)
  assert.equal(after.pagination.total, 37)
  assert.ok(after.state.agenda.every(row => row.fecha_hora >= '2026-12-17'))
})

test('CA5: query each day separately and flag PAC-052 on December 16', async () => {
  let total = 0
  for (const day of ['2026-12-16', '2026-12-17', '2026-12-18']) {
    const { state, pagination }: AgendaResponse = await (await get(`desde=${day}&hasta=${day}&limit=100`)).json()
    assert.ok(state.agenda.length > 0)
    assert.ok(state.agenda.every(row => row.fecha_hora.startsWith(day)))
    if (day === '2026-12-16') assert.ok(state.agenda.find(row => row.paciente_id === 'PAC-052')?.risk)
    total += pagination.total
  }
  const all: AgendaResponse = await (await get('')).json()
  assert.equal(total, all.pagination.total)
})

test('R1: reject early attendance without consuming the session version', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cupo-api-'))
  try {
    const api = agendaAPI(fileStore(directory))
    const post = (status: NextStatus, at: string, version: number, workspace?: string) =>
      api(
        new Request('http://localhost/api/agenda' + (workspace ? '?workspace=' + workspace : ''), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'transition', id: 'CIT-0086', status, at, version }),
        }),
      )
    const arrival = await post('llego', '2026-12-17 09:30', 0)
    assert.equal(arrival.status, 200)
    const { version, workspace }: AgendaResponse = await arrival.json()
    assert.equal((await post('atendida', '2026-12-17 10:59', version, workspace)).status, 422)
    const accepted = await post('atendida', '2026-12-17 11:00', version, workspace)
    assert.equal(accepted.status, 200)
    const result: AgendaResponse = await accepted.json()
    assert.ok(result.appointment)
    assert.equal(result.appointment.estado, 'atendida')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('R1/R2: persist the clock and reject rewinds without changing the session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cupo-clock-'))
  try {
    const store = fileStore(directory)
    const url = 'http://localhost/api/agenda'
    const post = (workspace: string | null | undefined, body: AgendaRequest) =>
      agendaAPI(store)(
        new Request(workspace ? url + '?workspace=' + workspace : url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      )
    const response = await post(null, { action: 'clock', at: '2026-12-17 08:55', version: 0 })
    assert.equal(response.status, 200)
    const { workspace, state, version }: AgendaResponse = await response.json()
    assert.equal(state.clock?.at, '2026-12-17 08:55')
    assert.ok(state.events.some(item => item.appointment === 'CIT-0049'))
    assert.equal((await post(workspace, { action: 'clock', at: '2026-12-16 08:00', version })).status, 422)
    assert.equal((await post(workspace, { action: 'tick', version: 0 })).status, 409)
    const resumed = await agendaAPI(store)(new Request(url + '?workspace=' + workspace))
    const saved: AgendaResponse = await resumed.json()
    assert.equal(saved.version, version)
    assert.deepEqual(saved.state.clock, state.clock)
    const updated = await post(workspace, { action: 'tick', version })
    assert.equal(updated.status, 200)
    const result: AgendaResponse = await updated.json()
    assert.deepEqual(result.state.events, state.events)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('R1: serve the typed agenda through the legacy HTTP handler', async () => {
  const url = 'http://localhost/api/agenda?group=confirmed&appointment=CIT-0068&limit=7'
  const response = await handleAgenda(new Request(url))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  const result: AgendaResponse = await response.json()
  assert.equal(result.version, 0)
  assert.equal(result.state.agenda.length, 7)
  assert.ok(result.appointment)
  assert.equal(result.appointment.cita_id, 'CIT-0068')
  assert.equal(result.appointment.estado, 'confirmada')
  assert.equal(typeof result.appointment.risk, 'boolean')
})

test('API: keep validation errors and storage failures independent of the transport adapter', async () => {
  const url = 'http://localhost/api/agenda'
  const broken = agendaAPI({
    async read() {
      throw new Error('Read failed')
    },
    async compareAndSet() {
      throw new Error('Write failed')
    },
  })
  const cases = [
    ['{}', 'text/plain', 415, 'Usa application/json.'],
    [' '.repeat(2049), 'application/json', 413, 'Solicitud demasiado grande.'],
    ['{', 'application/json', 400, 'JSON inválido.'],
    ['{"action":"unknown","version":0}', 'application/json', 400, 'Acción inválida.'],
    [
      '{"action":"clock","at":"2026-12-17 09:00","version":0}',
      'application/json',
      503,
      'No se pudo acceder al almacenamiento de la agenda.',
    ],
  ] as const
  for (const [body, type, status, message] of cases) {
    const response = await broken(new Request(url, { method: 'POST', headers: { 'Content-Type': type }, body }))
    assert.equal(response.status, status)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.deepEqual(await response.json(), { message })
  }
  const unavailable = await read(new Request(url, { method: 'POST' }))
  assert.equal(unavailable.status, 503)
  assert.deepEqual(await unavailable.json(), { message: 'Configura el almacenamiento de la API.' })
})
