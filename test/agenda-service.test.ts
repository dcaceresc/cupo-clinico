import assert from 'node:assert/strict'
import test from 'node:test'
import data from '../src/data/demo.json' with { type: 'json' }
import { parseQuery } from '../src/lib/agenda-query.ts'
import { offlineSession } from '../src/lib/offline-session.ts'
import { createAgendaService } from '../server/services/agenda-service.ts'
import type { AgendaRecord, AgendaRepository } from '../server/repositories/agenda-repository.ts'

const query = parseQuery(new URLSearchParams('group=history&limit=7'))!
const workspace = 'example'
const appointment = 'CIT-0068'
const clock = { action: 'clock', at: '2026-12-17 10:29', version: 0 } as const

function fixture() {
  let instant = 0
  let saved: AgendaRecord | undefined
  const repository: AgendaRepository = {
    async read(key) {
      if (!saved || key !== workspace) return null
      const record = saved
      return { revision: String(record.version), load: () => structuredClone(record) }
    },
    async save(key, revision, record) {
      assert.equal(key, workspace)
      if (revision !== (saved ? String(saved.version) : null)) return false
      saved = structuredClone(record)
      return true
    },
  }
  const now = () => instant
  const { execute } = createAgendaService({ repository, data, now, newId: () => workspace })
  return {
    repository,
    execute,
    now,
    advance: (ms: number) => {
      instant += ms
    },
  }
}

test('R1: persist automatic closure even when the arrival at the deadline is rejected', async () => {
  const { execute, advance } = fixture()
  await execute({ workspace: null, query, input: clock })
  advance(60_000)
  const result = await execute({
    workspace,
    query,
    input: { action: 'transition', id: appointment, status: 'llego', version: 1 },
  })
  assert.equal(result, 'rejected')
  const latest = await execute({ workspace, query, appointment })
  assert.ok(typeof latest !== 'string' && latest.appointment)
  assert.equal(latest.version, 2)
  assert.equal(latest.appointment.estado, 'no_asistio')
  assert.equal(latest.state.events.filter(event => event.appointment === appointment).length, 1)
})

test('R1: retry competing reads but never replay a failed write', async () => {
  const { execute, advance, repository } = fixture()
  await execute({ workspace: null, query, input: clock })
  let attempts = 0
  repository.save = async () => {
    attempts++
    return false
  }
  const input = { action: 'transition', id: appointment, status: 'llego', version: 1 } as const
  assert.equal(await execute({ workspace, query, input }), 'conflict')
  assert.equal(attempts, 1)
  advance(60_000)
  assert.equal(await execute({ workspace, query }), 'conflict')
  assert.equal(attempts, 4)
})

test('R1: use identical time boundaries in the offline session and the service', async () => {
  const { execute, advance, now } = fixture()
  const local = offlineSession(data, 'test', null, undefined, now)
  await local.run(clock)
  await execute({ workspace: null, query, input: clock })
  for (const [elapsed, expected] of [
    [59_999, 'confirmada'],
    [1, 'no_asistio'],
  ] as const) {
    advance(elapsed)
    const remote = await execute({ workspace, query, appointment })
    const { state } = await local.run()
    assert.ok(typeof remote !== 'string' && remote.appointment)
    assert.equal(remote.appointment.estado, expected)
    assert.deepEqual(state.events, remote.state.events)
    assert.deepEqual(state.clock, remote.state.clock)
  }
})
