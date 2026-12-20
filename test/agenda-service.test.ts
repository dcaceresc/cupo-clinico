import assert from 'node:assert/strict'
import test from 'node:test'
import data from '../src/data/demo.json' with { type: 'json' }
import { memoryRepository } from './memory-repository.ts'
import { offlineSession } from '../src/lib/offline-session.ts'
import { createAgendaService } from '../server/services/agenda-service.ts'

const workspace = 'example'
const appointment = 'CIT-0068'
const clock = { action: 'clock', at: '2026-12-17 10:29', version: 0 } as const

function fixture() {
  let instant = 0
  const repository = memoryRepository()
  const now = () => instant
  const service = createAgendaService({ repository, data, now })
  return {
    repository,
    service,
    now,
    advance: (ms: number) => {
      instant += ms
    },
  }
}

test('R1: persist automatic closure even when the arrival at the deadline is rejected', async () => {
  const { service, advance, repository } = fixture()
  await service.mutate(workspace, clock, true)
  advance(60_000)
  const result = await service.mutate(workspace, { action: 'transition', id: appointment, status: 'llego', version: 1 })
  assert.equal(result, 'rejected')
  const latest = (await repository.read(workspace))!.load()
  assert.equal(latest.version, 2)
  assert.equal(latest.state.agenda.find(row => row.cita_id === appointment)?.estado, 'no_asistio')
  assert.equal(latest.state.events.filter(event => event.appointment === appointment).length, 1)
})

test('R1: retry competing reads but never replay a failed write', async () => {
  const { service, advance, repository } = fixture()
  await service.mutate(workspace, clock, true)
  let attempts = 0
  repository.save = async () => {
    attempts++
    return false
  }
  const input = { action: 'transition', id: appointment, status: 'llego', version: 1 } as const
  assert.equal(await service.mutate(workspace, input), 'conflict')
  assert.equal(attempts, 1)
  advance(60_000)
  assert.equal(await service.session(workspace), 'conflict')
  assert.equal(attempts, 4)
})

test('R1: use identical time boundaries in the offline session and the service', async () => {
  const { service, advance, now, repository } = fixture()
  const local = offlineSession(data, 'test', null, undefined, now)
  await local.run(clock)
  await service.mutate(workspace, clock, true)
  for (const [elapsed, expected] of [
    [59_999, 'confirmada'],
    [1, 'no_asistio'],
  ] as const) {
    advance(elapsed)
    await service.session(workspace)
    const remote = (await repository.read(workspace))!.load()
    const { state } = await local.run()
    assert.equal(remote.state.agenda.find(row => row.cita_id === appointment)?.estado, expected)
    assert.deepEqual(state.events, remote.state.events)
    assert.deepEqual(state.clock, remote.state.clock)
  }
})
