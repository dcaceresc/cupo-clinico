import type { AgendaStore } from '../server/store.ts'
import type { AgendaAction, AgendaState } from '../src/lib/agenda-types.ts'
import type { AgendaResponse } from '../src/lib/agenda-query.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { agendaAPI } from '../server/agenda-api.ts'
import data from '../src/data/demo.json' with { type: 'json' }
import { reference, simulatedTime } from '../src/lib/agenda.ts'
import { offlineSession } from '../src/lib/offline-session.ts'

function session() {
  let now = 1_800_000_000_000
  let saved: string | null = null
  const store: AgendaStore = {
    read: async () => saved,
    compareAndSet: async (_key, before, next) => {
      if (saved !== before) return false
      saved = next
      return true
    },
  }
  const api = agendaAPI(store, () => now)
  let workspace: string | undefined
  let version = 0

  async function request(input?: AgendaAction & { version?: number }, status = 200, appointment = 'CIT-0068') {
    const url = new URL('http://localhost/api/agenda')
    if (workspace) url.searchParams.set('workspace', workspace)
    if (!input) url.searchParams.set('appointment', appointment)
    const response = await api(
      new Request(
        url,
        input
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ version, ...input }),
            }
          : {},
      ),
    )
    assert.equal(response.status, status)
    const payload: AgendaResponse = await response.json()
    if (response.ok) {
      assert.equal(payload.serverNow, now)
      workspace = payload.workspace
      version = payload.version
    }
    return payload
  }
  return {
    request,
    advance: (ms: number) => {
      now += ms
    },
  }
}

const id = 'CIT-0068'
const start = (at: string): AgendaAction => ({ action: 'clock', at: '2026-12-17 ' + at })

test('R2: use server seconds for both cancellation actions and ignore supplied timestamps', async () => {
  for (const action of ['cancel', 'transition'] as const) {
    for (const [elapsed, status] of [
      [0, 'open'],
      [999, 'open'],
      [1000, 'late'],
      [55_000, 'late'],
    ] as const) {
      const { request, advance } = session()
      await request(start('09:00'))
      advance(elapsed)
      const result = await request({ action, status: 'cancelada', id, at: '2026-12-17 08:55' })
      const recovery = result.state.recoveries[id]
      assert.equal(recovery.status, status)
      assert.equal(recovery.at, '2026-12-17 09:00:' + String(Math.floor(elapsed / 1000)).padStart(2, '0'))
    }
  }
})

test('R2: reapplying the current minute cannot undo elapsed seconds', async () => {
  const { request, advance } = session()
  await request(start('09:00'))
  advance(55_000)
  await request(start('09:00'))
  const result = await request({ action: 'cancel', id })
  assert.equal(result.state.recoveries[id].status, 'late')
})

test('R1: reject future attendance and resolve current actions without client time', async () => {
  const { request, advance } = session()
  await request(start('09:59'))
  await request({ action: 'transition', status: 'llego', id })
  await request({ action: 'transition', status: 'atendida', id, at: '2026-12-17 10:00' }, 422)
  advance(60_000)
  const attended = await request({ action: 'transition', status: 'atendida', id })
  assert.ok(attended.appointment)
  assert.equal(attended.appointment.estado, 'atendida')
  assert.equal(attended.state.events[0].at, '2026-12-17 10:00:00')
})

test('R5: expire offers before accepting replies and persist closures on rejected writes', async () => {
  const { request, advance } = session()
  await request(start('08:55'))
  await request({ action: 'cancel', id })
  advance(12_000)
  const rejected = await request({ action: 'respond', id, reply: 'rejected', at: '2026-12-17 08:56' })
  assert.equal(rejected.state.recoveries[id].offers[0].respondedAt, '2026-12-17 08:55:12')
  advance(65 * 60_000 - 12_000)
  await request({ action: 'respond', id, reply: 'accepted', at: '2026-12-17 09:59' }, 422)
  const result = await request()
  assert.equal(result.version, rejected.version + 1)
  assert.equal(result.state.recoveries[id].offers.at(-1)?.reply, 'unavailable')
  assert.equal(result.slots.length, 0)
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
  await request({ action: 'tick', version: initial.version }, 409)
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
