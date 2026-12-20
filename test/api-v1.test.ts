import assert from 'node:assert/strict'
import test from 'node:test'
import data from '../src/data/demo.json' with { type: 'json' }
import { agendaHandler } from '../server/agenda-http.ts'
import { sessionContext } from '../server/api/http.ts'
import { readResource, resourceQuery } from '../server/api/resources.ts'
import { resourceReader } from '../server/services/resource-service.ts'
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
    async read(id) {
      return records.get(id) ?? null
    },
    async compareAndSet(id, previous, next) {
      if ((records.get(id) ?? null) !== previous) return false
      records.set(id, next)
      return true
    },
  })
  const service = createAgendaService({ data, repository, newId: () => key, now: () => now })
  const legacy = agendaHandler(service)
  const read = resourceReader({ database: () => null, legacy: service, service: async () => service, now: () => now })
  const get = (workspace: string | null) => readResource(new Request(url), workspace, 'session', undefined, read)
  assert.deepEqual(await (await get(null)).json(), { data: { workspace: null, version: 0, serverNow: 0 } })
  assert.equal((await get(key)).status, 404)
  const created = await legacy(
    new Request('http://localhost/api/agenda', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clock', at: '2026-12-17 10:29', version: 0 }),
    }),
  )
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
  const unavailable = async (): Promise<never> => {
    throw new Error('private')
  }
  for (const [request, status, code] of [
    [new Request(url, { method: 'POST' }), 405, 'method'],
    [new Request(url + '?page=1'), 400, 'invalidQuery'],
    [new Request(url), 503, 'unavailable'],
  ] as const) {
    const response = await readResource(request, null, 'session', undefined, unavailable)
    assert.equal(response.status, status)
    if (status === 405) assert.equal(response.headers.get('allow'), 'GET, HEAD')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const { error } = await response.json()
    assert.equal(error.code, code)
    assert.doesNotMatch(error.message, /private/)
  }
})

test('R1: reject duplicate, unsupported, malformed and oversized resource filters', () => {
  for (const params of [
    'page=0',
    'page=1&page=2',
    'limit=101',
    'priority=low',
    'center=',
    'group=history',
    'patient=%00',
  ]) {
    assert.equal(resourceQuery('waiting', new URLSearchParams(params)), null)
  }
  assert.equal(resourceQuery('appointment', new URLSearchParams(), '../a'), null)
  assert.equal(resourceQuery('appointments', new URLSearchParams('desde=2026-02-29')), null)
  assert.equal(resourceQuery('offers', new URLSearchParams('reply=other')), null)
  assert.equal(resourceQuery('appointments', new URLSearchParams('patient=pac-01&limit=100'))?.patient, 'PAC01')
})

test('R1: legacy resources return bounded projections and never expose unrelated records', async () => {
  for (const resource of [
    'appointments',
    'waiting',
    'reminders',
    'events',
    'specialties',
    'centers',
    'professionals',
    'boxes',
    'offers',
    'slots',
  ] as const) {
    const response = await readResource(new Request(url + '?limit=2'), null, resource, 'CIT-0068')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const result = await response.json()
    assert.deepEqual(Object.keys(result.data).sort(), ['items', 'pagination'])
    assert.ok(result.data.items.length <= 2)
    assert.equal(result.meta.version, 0)
  }
  const missing = await readResource(new Request(url), null, 'appointment', 'CIT-unknown')
  assert.equal(missing.status, 404)
  assert.equal((await missing.json()).error.code, 'missingAppointment')
})

test('R1: document all v1 routes with resolvable OpenAPI references', async () => {
  const { default: spec } = await import('../public/openapi.json', { with: { type: 'json' } })
  const routes = Object.entries(spec.paths).filter(
    ([path, operations]) => path.startsWith('/api/v1/') && 'get' in operations,
  )
  assert.equal(routes.length, 15)
  const writes = Object.entries(spec.paths).filter(
    ([path, operations]) => path.startsWith('/api/v1/') && ('put' in operations || 'post' in operations),
  )
  assert.equal(writes.length, 9)
  for (const [, operations] of writes) {
    const write = 'put' in operations ? operations.put : 'post' in operations ? operations.post : null
    assert.ok(write)
    const success = write.responses[200]
    assert.ok('content' in success && 'example' in success.content['application/json'])
    const rejected = '422' in write.responses ? write.responses[422] : write.responses[409]
    assert.ok('example' in rejected.content['application/json'])
  }
  for (const match of JSON.stringify(spec).matchAll(/"\$ref":"#\/([^"]+)"/g)) {
    let value: unknown = spec
    for (const key of match[1].split('/')) {
      assert.ok(value && typeof value === 'object' && Object.hasOwn(value, key), match[1])
      value = Reflect.get(value, key)
    }
  }
})
