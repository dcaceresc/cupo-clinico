import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { QueryObserver } from '@tanstack/react-query'
import { createAgendaClient } from '../src/lib/dashboard/agenda-client.ts'
import { createDashboard } from '../src/lib/dashboard/controller.ts'
import { affected, resourceOptions } from '../src/lib/dashboard/query-keys.ts'
import { reference } from '../src/lib/simulation-time.ts'

const client = createAgendaClient()
const workspace = 'ded2d447-e334-4b83-8744-85a2c2984ea3'
function clock(at = reference, version = 1) {
  return Response.json({
    data: {
      clock: { at, day: at.slice(0, 10), startedAt: 1000 },
      simulatedAt: at + ':00',
      nextCloseAt: null,
      pendingCount: 0,
    },
    meta: { version, serverNow: 1000 },
  })
}

test('Agenda: cancel obsolete dates and prevent late responses from changing the selected page', async t => {
  const { cache } = createDashboard()
  t.after(() => cache.clear())
  const slow = Promise.withResolvers<Response>()
  let signal: AbortSignal | null | undefined
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.includes('2026-12-17')) {
      signal = init.signal
      return slow.promise
    }
    return Response.json({ data: { items: [{ cita_id: 'new' }] } })
  })
  const day = (desde: string) => resourceOptions(client, workspace, 'appointments', { desde, hasta: desde, page: 1 })
  const observer = new QueryObserver(cache, day('2026-12-17'))
  t.after(observer.subscribe(() => {}))
  observer.setOptions(day('2026-12-18'))
  assert.ok(signal?.aborted)
  slow.resolve(Response.json({ data: { items: [{ cita_id: 'old' }] } }))
  await setImmediate()
  assert.equal(observer.getCurrentResult().data?.data.items[0].cita_id, 'new')
  assert.equal(cache.getQueryData(day('2026-12-17').queryKey), undefined)
})

test('Agenda: deduplicate reads, reuse fresh pages and isolate sessions and filters', async t => {
  const { cache } = createDashboard()
  t.after(() => cache.clear())
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url)
    return Response.json({ data: { items: [] } })
  })
  const read = (key: string | null, page: number, patient = '') =>
    cache.query(resourceOptions(client, key, 'waiting', { page, patient, limit: 7 }))
  await Promise.all([read(workspace, 1), read(workspace, 1)])
  await read(workspace, 1)
  assert.equal(urls.length, 1)
  await read(null, 1)
  await read(workspace, 2)
  await read(workspace, 2, 'PAC-200')
  assert.equal(urls.length, 4)
  assert.ok(urls.every(url => url.startsWith('/api/v1/waiting-list?')))
  assert.match(urls[3], /patient=PAC-200/)
  assert.equal(resourceOptions(client, workspace, 'specialties').staleTime, 86_400_000)
  assert.equal(resourceOptions(client, workspace, 'appointments').staleTime, 30_000)
})

test('Simulation: restore the server day on reload and keep a manually selected date on refresh', async t => {
  const controller = createDashboard()
  const paths: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    paths.push(url.split('?')[0])
    return url.includes('/clock')
      ? clock('2026-12-17 09:59')
      : Response.json({ data: { workspace, version: 1, serverNow: 1000 } })
  })
  t.after(controller.start(client, workspace))
  await setImmediate()
  assert.deepEqual(paths.sort(), ['/api/v1/clock', '/api/v1/session'])
  assert.equal(controller.get().day, '2026-12-17')
  assert.equal(controller.time().slice(0, 16), '2026-12-17 09:59')
  controller.selectDay('2026-12-18')
  await controller.refresh()
  assert.equal(controller.get().day, '2026-12-18')
})

test('Simulation: reset into a new workspace with a running clock and clear cached data', async t => {
  const controller = createDashboard()
  const reset = crypto.randomUUID()
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.includes('/reset')) {
      assert.equal(init.method, 'POST')
      return Response.json({ data: { workspace: reset, version: 1, serverNow: 1000 } })
    }
    if (url.includes('/clock')) return clock(url.includes(reset) ? reference : '2026-12-17 16:00')
    return Response.json({ data: { workspace, version: 1, serverNow: 1000 } })
  })
  t.after(controller.start(client, workspace))
  await setImmediate()
  const key = controller.options('waiting', { patient: 'PAC-200' }).queryKey
  controller.cache.setQueryData([...key], { data: [] })
  await controller.perform({ action: 'clock', at: reference }, true)
  assert.equal(controller.get().workspace, reset)
  assert.equal(controller.get().revision, 1)
  assert.equal(controller.cache.getQueryData(key), undefined)
  assert.ok(controller.get().clock?.clock)
  assert.equal(controller.time().slice(0, 16), reference)
})

test('R1: resynchronize a conflict and prevent duplicate writes while a transition is pending', async t => {
  const controller = createDashboard()
  let writes = 0
  let reads = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      writes++
      assert.equal(url, '/api/v1/appointments/CIT-0069/confirm?workspace=' + workspace)
      assert.deepEqual(JSON.parse(String(init.body)), { version: 1 })
      return Response.json({ error: { code: 'conflict', message: 'Conflict' } }, { status: 409 })
    }
    if (url.includes('/clock')) return clock(reference, ++reads)
    return Response.json({ data: { workspace, version: 1, serverNow: 1000 } })
  })
  t.after(controller.start(client, workspace))
  await setImmediate()
  const action = { action: 'transition', id: 'CIT-0069', status: 'confirmada' } as const
  await Promise.all([controller.perform(action), controller.perform(action)])
  assert.equal(writes, 1)
  assert.equal(controller.get().version, 2)
  assert.equal(controller.get().error, 'Conflict')
  assert.equal(controller.get().busy, false)
})

test('R5: invalidate waiting patients only on acceptance and scope replies to the current offer', async t => {
  const command = { action: 'reply', id: 'CIT-0068', patient: 'PAC-022', reply: 'rejected' } as const
  assert.ok(!affected(command).includes('waiting'))
  assert.ok(affected({ ...command, reply: 'accepted' }).includes('waiting'))
  assert.ok(!affected(command).includes('specialties'))
  let request = ''
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    request = url
    return Response.json({ data: { workspace, version: 2 } })
  })
  await client.write(workspace, { ...command, version: 1 })
  assert.equal(request, '/api/v1/offers/CIT-0068%3APAC-022/response?workspace=' + workspace)
})

test('R1: replace the cache when another tab switches workspaces during a pending read', async t => {
  const controller = createDashboard()
  const next = crypto.randomUUID()
  const slow = Promise.withResolvers<Response>()
  let delay = false
  let signal: AbortSignal | null | undefined
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const switched = url.includes(next)
    if (url.includes('/session')) return Response.json({ data: { workspace: switched ? next : workspace, version: 1 } })
    if (delay && !switched) {
      signal = init.signal
      return slow.promise
    }
    return switched ? clock(reference) : clock('2026-12-17 09:30')
  })
  t.after(controller.start(client, workspace))
  await setImmediate()
  const old = controller.options('waiting', { page: 1 }).queryKey
  controller.cache.setQueryData([...old], { data: [] })
  controller.selectDay('2026-12-18')
  delay = true
  const stale = controller.refresh()
  await controller.refresh(next)
  slow.resolve(clock('2026-12-17 09:31', 2))
  await stale
  assert.ok(signal?.aborted)
  assert.equal(controller.cache.getQueryData(old), undefined)
  assert.equal(controller.get().workspace, next)
  assert.equal(controller.get().day, '2026-12-16')
  assert.equal(controller.get().version, 1)
  assert.equal(controller.get().revision, 1)
})

test('R1: invalidate cached appointments and open details on an external change, keeping catalogs fresh', async t => {
  const controller = createDashboard()
  let version = 1
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    url.includes('/clock') ? clock('2026-12-17 09:30', version) : Response.json({ data: { workspace, version } }),
  )
  t.after(controller.start(client, workspace))
  await setImmediate()
  const keys = (
    ['appointments', 'appointment', 'events', 'slots', 'offers', 'metrics', 'reminders', 'waiting', 'boxes'] as const
  ).map(name => controller.options(name, {}).queryKey)
  for (const key of keys) controller.cache.setQueryData([...key], { data: [] })
  await controller.refresh()
  for (const key of keys) assert.equal(controller.cache.getQueryState(key)?.isInvalidated, false)
  version++
  await controller.refresh()
  for (const key of keys) assert.equal(controller.cache.getQueryState(key)?.isInvalidated, key[1] !== 'boxes', key[1])
})

test('R1: process a session change received while saving an appointment', async t => {
  const next = crypto.randomUUID()
  const pending = Promise.withResolvers<Response>()
  const controller = createDashboard()
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (init.method === 'POST') return pending.promise
    if (url.includes('/session')) return Response.json({ data: { version: 1 } })
    return url.includes(next) ? clock(reference) : clock('2026-12-17 09:30', 2)
  })
  t.after(controller.start(client, workspace))
  await setImmediate()
  const saving = controller.perform({ action: 'transition', id: 'CIT-0060', status: 'llego' })
  await controller.refresh(next)
  pending.resolve(Response.json({ data: { workspace, version: 2 } }))
  assert.equal(await saving, undefined)
  assert.equal(controller.get().workspace, next)
  assert.equal(controller.get().version, 1)
  assert.equal(controller.get().busy, false)
})

test('R1: a tab notification supersedes an in-flight clock read for the same workspace', async t => {
  const controller = createDashboard()
  const delayed = Promise.withResolvers<Response>()
  let reads = 0
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('/session')) return Response.json({ data: { workspace, version: 1 } })
    reads++
    if (reads === 2) return delayed.promise
    return reads === 1 ? clock(reference) : clock('2026-12-17 10:00', 2)
  })
  t.after(controller.start(client, workspace))
  await setImmediate()
  const first = controller.refresh()
  const second = controller.refreshFromTab()
  delayed.resolve(clock(reference))
  await Promise.all([first, second])
  assert.equal(controller.get().version, 2)
  assert.equal(controller.get().day, '2026-12-17')
  assert.equal(controller.get().error, '')
})

test('R1: reuse only the current agenda page when preparing the detail', async t => {
  const controller = createDashboard()
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    url.includes('/clock') ? clock() : Response.json({ data: { workspace, version: 1 } }),
  )
  t.after(controller.start(client, workspace))
  await setImmediate()
  const params = { page: 1, limit: 7 }
  const page = controller.options('appointments', params).queryKey
  const detail = controller.options('appointment', { id: 'CIT-0068' }).queryKey
  for (const version of [0, 1]) {
    controller.cache.setQueryData([...page], { data: { items: [{ cita_id: 'CIT-0068' }] }, meta: { version } })
    controller.prepareDetail('CIT-0068', params)
    assert.equal(Boolean(controller.cache.getQueryData(detail)), version === 1)
  }
  controller.cache.removeQueries({ queryKey: detail })
  await controller.cache.invalidateQueries({ queryKey: page })
  controller.prepareDetail('CIT-0068', params)
  assert.equal(controller.cache.getQueryData(detail), undefined)
})

test('R2: refresh the clock when a cancellation response lacks the optional offer data', async t => {
  const controller = createDashboard()
  let reads = 0
  const id = 'CIT-0068'
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (init.method === 'POST')
      return Response.json({
        data: {
          workspace,
          version: 2,
          serverNow: 1000,
          recovery: 'open',
          offer: { id: id + ':PAC-022', paciente_id: 'PAC-022' },
        },
      })
    if (url.includes('/clock')) return clock(reference, ++reads)
    return Response.json({ data: { workspace, version: 1 } })
  })
  t.after(controller.start(client, workspace))
  await setImmediate()
  controller.cache.setQueryData([...controller.options('appointment', { id }).queryKey], { data: { cita_id: id } })
  await controller.perform({ action: 'transition', id, status: 'cancelada' })
  assert.equal(reads, 2)
  assert.equal(controller.get().version, 2)
  assert.equal(
    controller.cache.getQueryData(
      controller.options('offers', { appointment: id, reply: 'pending', page: 1, limit: 1 }).queryKey,
    ),
    undefined,
  )
})
