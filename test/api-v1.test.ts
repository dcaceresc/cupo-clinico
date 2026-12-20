import assert from 'node:assert/strict'
import test from 'node:test'
import data from '../src/data/demo.json' with { type: 'json' }
import { agendaHandler } from '../server/agenda-http.ts'
import { sessionContext } from '../server/api/http.ts'
import { readSession } from '../server/api/session.ts'
import { createAgendaService } from '../server/services/agenda-service.ts'
import { storedAgendas } from '../server/repositories/agenda-repository.ts'

const url = 'http://localhost/api/v1/session'
const key = 'a7aac9af-383b-4e01-9008-36e8ef85d337'

test('R1: accept only one canonical workspace and keep anonymous requests isolated', async () => {
  const parse = (params: string) => sessionContext(new URLSearchParams(params))
  assert.deepEqual(parse(''), { workspace: null })
  assert.deepEqual(parse('workspace=' + key), { workspace: key })
  for (const id of ['', 'abc', key.toUpperCase(), key + '&workspace=' + key, '00000000-0000-0000-0000-000000000000']) {
    const result = parse('workspace=' + id)
    assert.ok(result instanceof Response)
    assert.equal(result.status, 400)
    assert.equal((await result.json()).error.code, 'invalidSession')
  }
})

test('R1: session metadata shares legacy clock closures without exposing the agenda', async () => {
  let now = 0
  const records = new Map<string, string>()
  const repository = storedAgendas({
    async read(id) { return records.get(id) ?? null },
    async compareAndSet(id, previous, next) {
      if ((records.get(id) ?? null) !== previous) return false
      records.set(id, next)
      return true
    },
  })
  const service = createAgendaService({ data, repository, newId: () => key, now: () => now })
  const legacy = agendaHandler(service)
  const get = (workspace: string | null) => readSession(new Request(url), workspace, async () => service)
  assert.deepEqual(await (await get(null)).json(), { data: { workspace: null, version: 0, serverNow: 0 } })
  assert.equal((await get(key)).status, 404)
  const created = await legacy(new Request('http://localhost/api/agenda', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'clock', at: '2026-12-17 10:29', version: 0 }),
  }))
  assert.equal((await created.json()).workspace, key)
  now = 60_000
  const response = await get(key)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { data: { workspace: key, version: 2, serverNow: now } })
  const resumed = await legacy(new Request('http://localhost/api/agenda?appointment=CIT-0068&workspace=' + key))
  const body = await resumed.json()
  assert.equal(body.version, 2)
  assert.equal(body.appointment.estado, 'no_asistio')
})

test('R1: reject unsupported methods and filters before accessing storage and hide failures', async () => {
  const unavailable = async (): Promise<never> => { throw new Error('private') }
  for (const [request, status, code] of [
    [new Request(url, { method: 'POST' }), 405, 'method'],
    [new Request(url + '?page=1'), 400, 'invalidQuery'],
    [new Request(url), 503, 'unavailable'],
  ] as const) {
    const response = await readSession(request, null, unavailable)
    assert.equal(response.status, status)
    if (status === 405) assert.equal(response.headers.get('allow'), 'GET, HEAD')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const { error } = await response.json()
    assert.equal(error.code, code)
    assert.doesNotMatch(error.message, /private/)
  }
})
