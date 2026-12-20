import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import data from '../src/data/demo.json' with { type: 'json' }
import { agendaReader, parseQuery } from '../src/lib/agenda-query.ts'
import { initialState, processAgenda, reference } from '../src/lib/agenda.ts'
import { createDashboard } from '../src/lib/dashboard/controller.ts'

const reader = agendaReader(data)

function response(params: URLSearchParams, at = reference, version = 1) {
  const state = initialState(data)
  const serverNow = 1000
  processAgenda(state, { action: 'clock', at }, serverNow)
  const view = { ...reader(state)(parseQuery(params)!), serverNow, version }
  return { state, view }
}

test('Agenda: discard stale rows and versions when changing days during a slow request', async t => {
  const controller = createDashboard()
  const slow = Promise.withResolvers<ReturnType<typeof response>>()
  const requests: URLSearchParams[] = []
  let version: number | undefined
  t.after(controller.start({
    async request(params, options) {
      requests.push(params)
      if (options?.input) version = options.version
      return requests.length === 1 ? slow.promise : response(params, reference, 3)
    },
  }))
  controller.refresh({ day: '2026-12-17' })
  await setImmediate()
  slow.resolve(response(requests[0]))
  await setImmediate()
  const { filters, view, loading } = controller.get()
  assert.equal(filters.day, '2026-12-17')
  assert.equal(view?.pagination.desde, filters.day)
  assert.equal(loading, false)
  await controller.perform({ action: 'tick' })
  assert.equal(version, 3)
})

test('Simulation: restore the server day on reload and keep a manually selected date on refresh', async t => {
  const controller = createDashboard()
  const days: (string | null)[] = []
  t.after(controller.start({
    async request(params) {
      days.push(params.get('desde'))
      return response(params, '2026-12-17 09:59')
    },
  }))
  await setImmediate()
  assert.deepEqual(days, ['2026-12-16', '2026-12-17'])
  assert.equal(controller.time().slice(0, 16), '2026-12-17 09:59')
  controller.refresh({ day: '2026-12-18' })
  await setImmediate()
  controller.refresh()
  await setImmediate()
  assert.equal(controller.get().view?.pagination.desde, '2026-12-18')
})

test('Simulation: reset pending filters and start the clock with a fresh session', async t => {
  const controller = createDashboard()
  let fresh = false
  t.after(controller.start({
    async request(params, options) {
      if (options?.input) fresh = options.fresh
      return response(params, fresh ? reference : '2026-12-17 16:00')
    },
  }))
  await setImmediate()
  controller.refresh({ patient: 'PAC-200', group: 'confirmed' })
  const result = await controller.perform({ action: 'clock', at: reference }, true)
  assert.ok(fresh)
  assert.ok(result?.state.clock)
  assert.equal(result.pagination.desde, '2026-12-16')
  assert.equal(result.pagination.group, 'scheduled')
  assert.equal(controller.get().filters.patient, '')
  assert.equal(controller.get().loading, false)
  assert.equal(controller.time().slice(0, 16), reference)
})

test('Agenda: refresh conflicts and prevent duplicate writes while an action is pending', async t => {
  const controller = createDashboard()
  let writes = 0
  let reads = 0
  t.after(controller.start({
    async request(params, options) {
      if (options?.input) {
        writes++
        return { message: 'Conflict', refresh: true }
      }
      reads++
      return response(params, reference, reads)
    },
  }))
  await setImmediate()
  const action = controller.perform({ action: 'tick' })
  await controller.perform({ action: 'tick' })
  await action
  assert.equal(writes, 1)
  assert.equal(reads, 2)
  assert.equal(controller.get().error, 'Conflict')
  assert.equal(controller.get().busy, false)
})

test('Agenda: show the skeleton only for slow reads and clear it on failure or retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const controller = createDashboard()
  const delayed = Promise.withResolvers<{ message: string }>()
  let failed = false
  t.after(controller.start({
    async request(params) {
      if (failed) return response(params)
      return delayed.promise
    },
  }))
  t.mock.timers.tick(299)
  assert.equal(controller.get().skeleton, false)
  t.mock.timers.tick(1)
  assert.equal(controller.get().skeleton, true)
  delayed.resolve({ message: 'Unavailable' })
  await setImmediate()
  assert.equal(controller.get().skeleton, false)
  assert.equal(controller.get().unavailable, true)
  failed = true
  controller.refresh()
  await setImmediate()
  assert.equal(controller.get().unavailable, false)
  assert.equal(controller.get().error, '')
  assert.ok(controller.get().view)
})
