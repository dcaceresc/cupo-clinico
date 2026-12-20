import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import data from '../src/data/demo.json' with { type: 'json' }
import { writeResource } from '../server/api/mutations.ts'
import { storedAgendas } from '../server/repositories/agenda-repository.ts'
import { createAgendaService } from '../server/services/agenda-service.ts'

const id = 'CIT-0068'
const base = 'http://localhost/api/v1/'
type Operation = Parameters<typeof writeResource>[2]

function fixture(template = data) {
  const records = new Map<string, string>()
  const repository = storedAgendas({
    async read(key) {
      return records.get(key) ?? null
    },
    async compareAndSet(key, prior, next) {
      if ((records.get(key) ?? null) !== prior) return false
      records.set(key, next)
      return true
    },
  })
  const workspace = randomUUID()
  let now = 100
  const service = createAgendaService({ repository, data: template, now: () => now, newId: randomUUID })
  function write(operation: Operation, body: object, target = id) {
    const reset = operation === 'reset'
    const request = new Request(base + (reset ? 'session/reset' : operation + '?workspace=' + workspace), {
      method: operation === 'clock' ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return writeResource(request, reset ? null : workspace, operation, target, async () => service)
  }
  async function ok(operation: Operation, body: object, target = id) {
    const response = await write(operation, body, target)
    assert.equal(response.status, 200, operation)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const result = await response.json()
    assert.equal(result.data.workspace, workspace)
    assert.ok(!('state' in result.data))
    return result.data
  }
  return {
    write,
    ok,
    workspace,
    advance: (ms: number) => {
      now += ms
    },
    saved: async () => (await repository.read(workspace))!.load(),
  }
}

test('R1: create a session on the first transition without starting the simulation clock', async () => {
  const { write, ok, saved } = fixture()
  const input = { version: 0, create: true }
  assert.equal((await write('offer', input)).status, 400)
  assert.equal((await write('confirm', { version: 1, create: true }, 'CIT-0069')).status, 400)
  assert.equal((await ok('confirm', input, 'CIT-0069')).version, 1)
  assert.equal((await saved()).state.clock, undefined)
  assert.equal((await write('confirm', input, 'CIT-0069')).status, 409)
  assert.equal((await saved()).version, 1)
})

test('R1: reset starts the clock once and clock updates respect version and direction', async () => {
  const { write, ok, workspace, advance, saved } = fixture()
  assert.equal((await write('confirm', { version: 1 })).status, 404)
  const results = await Promise.all([write('reset', { workspace }), write('reset', { workspace })])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  assert.equal((await saved()).state.clock?.at, '2026-12-16 12:00')
  advance(56_000)
  const same = await ok('clock', { version: 1, at: '2026-12-16 12:00' })
  assert.equal(same.clock.startedAt, 100)
  assert.equal((await write('clock', { version: 2, at: '2026-12-16 11:59' })).status, 422)
  assert.equal((await write('clock', { version: 2, at: '2026-12-19 00:00' })).status, 400)
  assert.equal((await write('reset', { workspace })).status, 409)
  assert.equal((await saved()).version, 2)
})

test('R1/CA4: confirm, arrive early, attend at start and reject a subsequent absence', async () => {
  const { ok, write, workspace, advance } = fixture()
  const target = 'CIT-0069'
  await ok('reset', { workspace, at: '2026-12-17 09:59' })
  assert.equal((await ok('confirm', { version: 1 }, target)).estado, 'confirmada')
  assert.equal((await ok('arrival', { version: 2 }, target)).estado, 'llego')
  assert.equal((await write('attend', { version: 3 }, target)).status, 422)
  assert.equal((await write('attend', { version: 3, at: '2026-12-17 10:00' }, target)).status, 400)
  advance(60_000)
  assert.equal((await ok('attend', { version: 3 }, target)).estado, 'atendida')
  assert.equal((await write('no-show', { version: 4 }, target)).status, 422)
})

test('R1: manual absence starts at the next minute and arrival at the deadline persists closures', async () => {
  const { ok, write, workspace, advance, saved } = fixture()
  await ok('reset', { workspace, at: '2026-12-17 10:00' })
  advance(59_999)
  assert.equal((await write('no-show', { version: 1 })).status, 422)
  advance(1)
  assert.equal((await ok('no-show', { version: 1 })).estado, 'no_asistio')
  advance(29 * 60_000)
  assert.equal((await write('arrival', { version: 2 }, 'CIT-0070')).status, 422)
  const { state, version } = await saved()
  assert.equal(version, 3)
  assert.equal(state.agenda.find(row => row.cita_id === 'CIT-0070')?.estado, 'no_asistio')
  assert.equal(state.agenda.find(row => row.cita_id === 'CIT-0069')?.estado, 'cancelada')
  assert.equal(state.recoveries['CIT-0069'], undefined)
})

test('R2/CA3: a cancellation one second inside the 60 minute boundary never creates an offer', async () => {
  const { ok, write, workspace, advance } = fixture()
  await ok('reset', { workspace, at: '2026-12-17 09:00' })
  advance(1000)
  const result = await ok('cancel', { version: 1 })
  assert.equal(result.recovery, 'late')
  assert.equal(result.offer, null)
  assert.equal((await write('offer', { version: 2 })).status, 404)
})

test('CA1/CA2/R5: pin replies to the offered patient and never repeat an offer on retry', async () => {
  const { ok, write, workspace, saved } = fixture()
  await ok('reset', { workspace, at: '2026-12-17 09:00' })
  const first = await ok('cancel', { version: 1 })
  assert.equal(first.offer.id, id + ':PAC-022')
  assert.equal((await write('cancel', { version: 1 })).status, 409)
  const pending = await ok('offer', { version: 2 })
  assert.deepEqual(pending, first)
  const next = await ok('reply', { version: 2, reply: 'rejected' }, encodeURIComponent(first.offer.id))
  assert.equal(next.offer.id, id + ':PAC-014')
  assert.equal((await write('reply', { version: 3, reply: 'accepted' }, first.offer.id)).status, 409)
  assert.equal((await write('reply', { version: 3, reply: 'accepted' }, id + ':PAC-888')).status, 404)
  const third = await ok('reply', { version: 3, reply: 'unanswered' }, next.offer.id)
  assert.equal(third.offer.id, id + ':PAC-031')
  const assigned = await ok('reply', { version: 4, reply: 'accepted' }, third.offer.id)
  assert.equal(assigned.replacement, id + '-R')
  const { state } = await saved()
  assert.deepEqual(
    state.recoveries[id].offers.map(row => row.reply),
    ['rejected', 'unanswered', 'accepted'],
  )
})

test('R1: reject malformed writes before accessing storage', async () => {
  const key = randomUUID()
  const unavailable = async (): Promise<never> => {
    throw new Error('Unexpected database access')
  }
  for (const [method, type, body, status] of [
    ['DELETE', 'application/json', '{}', 405],
    ['POST', 'text/plain', '{}', 415],
    ['POST', 'application/json', '{', 400],
    ['POST', 'application/json', 'ñ'.repeat(1025), 413],
    ['POST', 'application/json', '{"version":-1}', 400],
    ['POST', 'application/json', '{"version":1,"status":"atendida"}', 400],
  ] as const) {
    const request = new Request(base, { method, headers: { 'Content-Type': type }, body })
    const result = await writeResource(request, key, 'arrival', id, unavailable)
    assert.equal(result.status, status)
    assert.ok((await result.json()).error.code)
  }
})

test('R3/R4: generate an offer when another cancellation frees an eligible patient', async () => {
  const template = structuredClone(data)
  template.lista_espera = template.lista_espera.filter(person => person.paciente_id === 'PAC-022')
  const overlap = template.agenda.find(row => row.cita_id === 'CIT-0070')!
  overlap.paciente_id = 'PAC-022'
  const { ok, write, workspace, saved } = fixture(template)
  await ok('reset', { workspace, at: '2026-12-17 08:55' })
  assert.equal((await ok('cancel', { version: 1 })).recovery, 'exhausted')
  assert.equal((await write('offer', { version: 2 })).status, 422)
  assert.equal((await saved()).version, 2)
  await ok('cancel', { version: 2 }, overlap.cita_id)
  const generated = await ok('offer', { version: 3 })
  assert.equal(generated.offer.paciente_id, 'PAC-022')
  assert.equal(generated.recovery, 'open')
  assert.equal(generated.version, 4)
})

test('R2/R5: expire a pending offer at the start and keep the rejected acceptance out of the history', async () => {
  const { ok, write, workspace, advance, saved } = fixture()
  await ok('reset', { workspace, at: '2026-12-17 09:00' })
  const first = await ok('cancel', { version: 1 })
  advance(60 * 60_000)
  assert.equal((await write('reply', { version: 2, reply: 'accepted' }, first.offer.id)).status, 422)
  const { state } = await saved()
  assert.equal(state.recoveries[id].offers[0].reply, 'unavailable')
  assert.equal(state.recoveries[id].status, 'exhausted')
  assert.ok(!state.agenda.some(row => row.cita_id === id + '-R'))
})
