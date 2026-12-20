import { memoryRepository } from './memory-repository.ts'
import { createAgendaService } from '../server/services/agenda-service.ts'
import type { AgendaState, AgendaMutation } from '../src/lib/agenda-types.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import data from '../src/data/demo.json' with { type: 'json' }
import { reference, simulatedTime } from '../src/lib/agenda.ts'
import { offlineSession } from '../src/lib/offline-session.ts'

function session() {
  let now = 1_800_000_000_000
  const repository = memoryRepository()
  const service = createAgendaService({ data, repository, now: () => now })
  const workspace = 'test'
  let version = 0
  async function request(input?: Command, status = 200) {
    const result = input
      ? await service.mutate(workspace, { version, ...input }, version === 0)
      : await service.session(workspace)
    if (status === 200) {
      assert.ok(typeof result !== 'string')
      assert.equal(result.serverNow, now)
      version = result.version
    } else assert.equal(result, status === 409 ? 'conflict' : 'rejected')
    const record = (await repository.read(workspace))!.load()
    return { ...record, appointment: record.state.agenda.find(row => row.cita_id === id) }
  }
  return {
    request,
    advance: (ms: number) => {
      now += ms
    },
  }
}

const id = 'CIT-0068'
type Command<T = AgendaMutation> = T extends AgendaMutation ? Omit<T, 'version'> & { version?: number } : never
const start = (at: string): Extract<Command, { action: 'clock' }> => ({ action: 'clock', at: '2026-12-17 ' + at })

test('R2: use server seconds for cancellations', async () => {
  for (const [elapsed, status] of [
    [0, 'open'],
    [999, 'open'],
    [1000, 'late'],
    [55_000, 'late'],
  ] as const) {
    const { request, advance } = session()
    await request(start('09:00'))
    advance(elapsed)
    const result = await request({ action: 'transition', status: 'cancelada', id })
    const recovery = result.state.recoveries[id]
    assert.equal(recovery.status, status)
    assert.equal(recovery.at, '2026-12-17 09:00:' + String(Math.floor(elapsed / 1000)).padStart(2, '0'))
  }
})

test('R2: reapplying the current minute cannot undo elapsed seconds', async () => {
  const { request, advance } = session()
  await request(start('09:00'))
  advance(55_000)
  await request(start('09:00'))
  const result = await request({ action: 'transition', status: 'cancelada', id })
  assert.equal(result.state.recoveries[id].status, 'late')
})

test('R1: reject future attendance and resolve current actions without client time', async () => {
  const { request, advance } = session()
  await request(start('09:59'))
  await request({ action: 'transition', status: 'llego', id })
  await request({ action: 'transition', status: 'atendida', id }, 422)
  advance(60_000)
  const attended = await request({ action: 'transition', status: 'atendida', id })
  assert.ok(attended.appointment)
  assert.equal(attended.appointment.estado, 'atendida')
  assert.equal(attended.state.events[0].at, '2026-12-17 10:00:00')
})

test('R5: expire offers before accepting replies and persist closures on rejected writes', async () => {
  const { request, advance } = session()
  await request(start('08:55'))
  await request({ action: 'transition', status: 'cancelada', id })
  advance(12_000)
  const rejected = await request({ action: 'reply', id, patient: 'PAC-022', reply: 'rejected' })
  assert.equal(rejected.state.recoveries[id].offers[0].respondedAt, '2026-12-17 08:55:12')
  advance(65 * 60_000 - 12_000)
  await request({ action: 'reply', id, patient: 'PAC-014', reply: 'accepted' }, 422)
  const result = await request()
  assert.equal(result.version, rejected.version + 1)
  assert.equal(result.state.recoveries[id].offers.at(-1)?.reply, 'unavailable')
  assert.equal(Object.values(result.state.recoveries).filter(row => row.status === 'open').length, 0)
})

test('R1: concurrent reads after suspension close appointments once and refresh the open detail', async () => {
  const { request, advance } = session()
  const initial = await request(start('10:29'))
  assert.equal((await request()).version, initial.version)
  advance(60_000)
  const results = await Promise.all([request(), request(), request()])
  for (const result of results) {
    assert.equal(result.version, initial.version + 1)
    assert.ok(result.appointment)
    assert.equal(result.appointment.estado, 'no_asistio')
    assert.equal(result.state.events.filter(item => item.appointment === id).length, 1)
  }
  await request({ action: 'transition', id, status: 'llego', version: initial.version }, 409)
  assert.equal((await request()).version, initial.version + 1)
})

test('R1: an offline tab cannot overwrite another arrival when closing appointments', async () => {
  const map = new Map<string, string>()
  const storage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
  }
  const open = () => offlineSession(data, 'offline-test', storage, navigator.locks)
  const first = open()
  await first.run(start('09:29'))
  const second = open()
  const arrival = { action: 'transition', id: 'CIT-0053', status: 'llego' } as const
  assert.ok((await first.run({ ...arrival, status: 'confirmada' })).accepted)
  assert.ok((await first.run(arrival)).accepted)
  const saved: AgendaState = JSON.parse(map.get('offline-test')!)
  assert.ok(saved.clock)
  saved.clock.startedAt -= 61_000
  map.set('offline-test', JSON.stringify(saved))
  await second.run({ action: 'tick' })
  const latest = open().initial
  assert.equal(latest.agenda.find(row => row.cita_id === arrival.id)?.estado, 'llego')
  assert.equal(latest.agenda.find(row => row.cita_id === 'CIT-0054')?.estado, 'cancelada')
  assert.ok((await first.run({ action: 'cancel', id })).conflict)
  assert.equal(open().initial.recoveries[id], undefined)
})

test('R1: restarting the offline demo restores the agenda and persists a running clock', async () => {
  const map = new Map<string, string>()
  const storage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
  }
  const open = () => offlineSession(data, 'reset-test', storage, navigator.locks)
  const session = open()
  await session.run(start('09:40'))
  assert.ok((await session.run({ action: 'cancel', id })).accepted)
  const reset = await session.run({ action: 'clock', at: reference }, true)
  assert.ok(reset.accepted)
  assert.deepEqual(reset.state.events, [])
  assert.deepEqual(reset.state.recoveries, {})
  assert.deepEqual(reset.state.agenda, data.agenda)
  const { clock } = open().initial
  assert.ok(clock)
  assert.equal(simulatedTime(clock, clock.startedAt), '2026-12-16 12:00:00')
  assert.equal(simulatedTime(clock, clock.startedAt + 1000), '2026-12-16 12:00:01')
})

test('R1: offline tabs share revisions and distinguish a reset from an ordinary clock change', async () => {
  const map = new Map<string, string>()
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
  }
  const open = () => offlineSession(data, 'sync-test', storage, navigator.locks, () => 1000)
  const first = open()
  const second = open()
  const initial = await first.run(start('09:30'))
  const other = await second.run()
  assert.equal(other.version, initial.version)
  assert.equal(other.generation, initial.generation)
  await first.run(start('09:31'))
  const changed = await second.run()
  assert.equal(changed.version, initial.version + 1)
  assert.equal(changed.generation, initial.generation)
  await first.run({ action: 'clock', at: reference }, true)
  const reset = await second.run()
  assert.equal(reset.generation, changed.generation + 1)
  assert.equal(reset.state.clock?.at, reference)
  assert.equal((await open().run()).generation, reset.generation)
})
