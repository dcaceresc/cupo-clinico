import type { AgendaAction } from '../agenda-types.ts'
import type { AgendaResponse, AgendaView, Group } from '../agenda-query.ts'
import type { createAgendaClient } from './agenda-client.ts'
import { reference, simulatedTime } from '../simulation-time.ts'
import { pageSize } from './elements.ts'
import { saveWorkspace } from './workspace.ts'

export const emptyFilters = { specialty: '', professional: '', box: '', patient: '' }
const initial = { ...emptyFilters, group: 'scheduled' as Group, day: reference.slice(0, 10), page: 1 }
type Filters = typeof initial
export type AgendaRow = AgendaView['state']['agenda'][number]
interface Snapshot {
  filters: Filters
  view?: AgendaView
  detail?: AgendaRow
  busy: boolean
  loading: boolean
  skeleton: boolean
  unavailable: boolean
  error: string
}

function params({ day, group, page, ...fields }: Filters, workspace?: string) {
  const query = new URLSearchParams({ group, page: String(page), limit: String(pageSize), desde: day, hasta: day })
  if (workspace) query.set('workspace', workspace)
  for (const [key, value] of Object.entries(fields)) if (value) query.set(key, value)
  return query
}

type Client = ReturnType<typeof createAgendaClient>
export type DashboardController = ReturnType<typeof createDashboard>

export function createDashboard() {
  let snapshot: Snapshot = { filters: initial, busy: false, loading: true, skeleton: false, unavailable: false, error: '' }
  const listeners = new Set<() => void>()
  let client: Client
  let workspace: string | undefined
  let version = 0
  let serverOrigin: number | undefined
  let requestId = 0
  let debounce: ReturnType<typeof setTimeout> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = Promise.resolve()

  function update(changes: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...changes }
    listeners.forEach(listener => listener())
  }

  // El contador extrapola la hora de la respuesta. El servidor decide el instante de las acciones.
  const now = () => serverOrigin === undefined ? Date.now() : serverOrigin + performance.now()
  const time = () => simulatedTime(snapshot.view?.state.clock, now())

  function receive(view: AgendaResponse | AgendaView, filters: Filters, followDay: boolean) {
    if ('serverNow' in view) {
      serverOrigin = view.serverNow - performance.now()
      version = view.version
      if (workspace !== view.workspace) saveWorkspace(view.workspace)
      workspace = view.workspace
    }
    const day = simulatedTime(view.state.clock, now()).slice(0, 10)
    const redirect = followDay && day !== filters.day
    const detail = view.appointment && snapshot.detail?.cita_id === view.appointment.cita_id ? view.appointment : undefined
    update({
      filters: redirect ? { ...filters, day, page: 1 } : { ...filters, page: view.pagination.page },
      view, detail, loading: redirect, skeleton: redirect && snapshot.skeleton, unavailable: false,
    })
    return redirect
  }

  async function sync(id: number): Promise<void> {
    const { filters, view, detail } = snapshot
    const follow = view ? filters.day === view.state.clock?.day : filters.day === initial.day
    timer = setTimeout(() => {
      if (requestId === id) update({ skeleton: true })
    }, 300)
    try {
      const result = await client.request(params(filters, workspace), { appointment: detail?.cita_id })
      if (id !== requestId) return
      if ('message' in result) {
        if (result.missing && workspace) {
          workspace = undefined
          saveWorkspace()
          clearTimeout(timer)
          return sync(id)
        }
        throw new Error(result.message)
      }
      clearTimeout(timer)
      if (receive(result.view, filters, follow)) return sync(id)
    } catch (error) {
      if (id !== requestId) return
      clearTimeout(timer)
      update({ unavailable: true, loading: false, skeleton: false,
        error: error instanceof Error && error.message || 'No se pudo cargar la agenda.' })
    }
  }

  function refresh(changes?: Partial<Filters>) {
    if (snapshot.busy) return
    clearTimeout(debounce)
    clearTimeout(timer)
    const id = ++requestId
    const filters = changes ? { ...snapshot.filters, page: 1, ...changes } : snapshot.filters
    update({ filters, loading: true, error: '' })
    const run = () => { pending = sync(id) }
    if (changes?.patient) debounce = setTimeout(run, 200)
    else run()
  }

  async function perform(input: AgendaAction, fresh = false) {
    if (snapshot.busy) return
    update({ busy: true, error: '' })
    try {
      clearTimeout(debounce)
      await pending
      let filters = fresh ? initial : snapshot.filters
      if (input.action === 'clock') {
        const day = input.at.slice(0, 10)
        filters = { ...filters, day, page: day === filters.day ? filters.page : 1 }
      }
      const follow = filters.day === snapshot.view?.state.clock?.day
      const result = await client.request(params(filters, workspace), { input, version, fresh })
      if ('message' in result) {
        if (result.refresh || snapshot.loading) await sync(++requestId)
        if (result.message) update({ error: result.message })
        return
      }
      if (receive(result.view, filters, follow)) await sync(++requestId)
      return result.view
    } catch (error) {
      if (snapshot.loading) await sync(++requestId)
      update({ error: error instanceof Error && error.message || 'No se pudo guardar el cambio.' })
    } finally {
      update({ busy: false })
    }
  }

  return {
    get: () => snapshot,
    hasWorkspace: () => Boolean(workspace),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    start(source: Client, saved?: string) {
      client = source
      workspace = saved
      refresh()
      return () => {
        requestId++
        clearTimeout(debounce)
        clearTimeout(timer)
      }
    },
    select: (detail?: AgendaRow) => update({ detail, error: '' }),
    refresh, perform, time, now,
  }
}
