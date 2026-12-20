import { QueryClient, queryOptions } from '@tanstack/react-query'
import type { AgendaClient, Change, Name, Outcome, Params, Resources } from './agenda-client.ts'
import { ApiError } from './agenda-client.ts'
import { reference, simulatedTime } from '../simulation-time.ts'
import { saveWorkspace } from './workspace.ts'

const minute = 60_000
const hour = 60 * minute
const freshness: Record<Name, number> = {
  session: 0, clock: 0, appointments: 30_000, waiting: 30_000, slots: 30_000, metrics: 30_000, reminders: 30_000,
  appointment: 0, events: minute, offers: minute, specialties: 24 * hour, professionals: hour, boxes: hour, centers: hour,
}
const dynamic: Name[] = ['appointments', 'appointment', 'events', 'offers', 'slots', 'reminders', 'metrics', 'waiting']
type Command = { [K in Change['action']]: Omit<Extract<Change, { action: K }>, 'version'> }[Change['action']]

export function affected(change: Command): Name[] {
  if (change.action === 'clock') return dynamic.filter(name => name !== 'waiting')
  if (change.action === 'reply') return change.reply === 'accepted' ? dynamic : ['slots', 'offers', 'events', 'metrics']
  const names: Name[] = ['appointments', 'appointment', 'events', 'reminders']
  if (change.status === 'cancelada') names.push('slots', 'offers', 'metrics')
  if (change.status === 'no_asistio') names.push('metrics')
  return names
}

export function resourceOptions<K extends Name>(client: AgendaClient, key: string | null, name: K, params: Params = {}) {
  const staleTime = freshness[name]
  return queryOptions({
    queryKey: [key, name, params] as const,
    queryFn: ({ signal }) => client.read(key, name, params, signal),
    staleTime, gcTime: Math.max(staleTime, 5 * minute),
  })
}

interface Snapshot {
  workspace: string | null
  version: number
  day: string
  clock?: Resources['clock']
  busy: boolean
  error: string
  revision: number
}
export type DashboardController = ReturnType<typeof createDashboard>

export function createDashboard() {
  const cache = new QueryClient({ defaultOptions: { queries: {
    retry: false, refetchOnWindowFocus: false, networkMode: 'always', structuralSharing: false,
  } } })
  let client: AgendaClient
  let snapshot: Snapshot = {
    workspace: null, version: 0, day: reference.slice(0, 10), busy: false, error: '', revision: 0,
  }
  let origin = 0
  let sequence = 0
  const listeners = new Set<() => void>()
  const now = () => client?.offline ? Date.now() : origin + performance.now()
  const time = () => simulatedTime(snapshot.clock?.clock ?? undefined, now())

  function update(changes: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...changes }
    listeners.forEach(listener => listener())
  }

  async function invalidate(names: Name[], id?: string) {
    await cache.invalidateQueries({ predicate: ({ queryKey: [key, name, params] }) =>
      key === snapshot.workspace && names.includes(name as Name) &&
      (!id || (name !== 'appointment' && name !== 'events') || (params as Params).id === id) })
  }

  async function synchronize(initial = false, change?: Command, fresh = false, result?: Outcome) {
    const token = ++sequence
    const key = result?.workspace ?? snapshot.workspace
    const switched = key !== snapshot.workspace
    const previousDay = snapshot.clock?.simulatedAt.slice(0, 10) ?? reference.slice(0, 10)
    const load = <K extends 'clock' | 'session'>(name: K) => cache.query(resourceOptions(client, key, name))
    try {
      const [reading, session] = await Promise.all([load('clock'), initial ? load('session') : undefined])
      const clock = session && session.data.version > reading.meta!.version ? await load('clock') : reading
      if (token !== sequence) return
      const { serverNow, version } = clock.meta!
      origin = serverNow - performance.now()
      const day = snapshot.day === previousDay || change?.action === 'clock' ? clock.data.simulatedAt.slice(0, 10) : snapshot.day
      const external = result ? result.version !== version : version !== snapshot.version || client.offline
      update({ workspace: key, clock: clock.data, version, day, error: '', revision: snapshot.revision + Number(fresh) })
      if (!initial && !fresh && !switched) {
        if (external) await invalidate(dynamic)
        else if (change) await invalidate(affected(change), change.action === 'transition' ? change.id : undefined)
      }
    } catch (error) {
      if (token !== sequence) return
      if (key && error instanceof ApiError && ['invalidSession', 'missingSession'].includes(error.code)) {
        saveWorkspace()
        cache.clear()
        update({ workspace: null, clock: undefined, version: 0, revision: snapshot.revision + 1 })
        await synchronize(true)
      } else {
        // Una escritura aceptada sigue siendo válida aunque falle la lectura posterior.
        if (result) {
          update({ workspace: key, version: result.version, revision: snapshot.revision + Number(fresh),
            day: change?.action === 'clock' ? change.at.slice(0, 10) : snapshot.day })
          await invalidate(dynamic)
        }
        update({ error: error instanceof ApiError ? error.message : 'No se pudo sincronizar la agenda.' })
      }
    }
  }

  async function perform(change: Command, fresh = false) {
    if (snapshot.busy || !snapshot.clock) return
    ++sequence
    update({ busy: true, error: '' })
    try {
      await cache.cancelQueries({ queryKey: [snapshot.workspace, 'clock'] })
      const result = await client.write(snapshot.workspace, { ...change, version: snapshot.version }, fresh)
      if (fresh || result.workspace !== snapshot.workspace) {
        if (!client.offline) saveWorkspace(result.workspace ?? undefined)
        await cache.cancelQueries()
        cache.clear()
      }
      await synchronize(false, change, fresh, result)
      return result
    } catch (error) {
      await synchronize()
      update({ error: error instanceof ApiError ? error.message : 'No se pudo guardar el cambio. Revisa la conexión.' })
    } finally {
      update({ busy: false })
    }
  }

  return {
    cache, now, time, perform,
    get: () => snapshot,
    options: <K extends Name>(name: K, params: Params) => resourceOptions(client, snapshot.workspace, name, params),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    selectDay: (day: string) => update({ day }),
    async refresh() {
      if (!snapshot.busy) await synchronize(!snapshot.clock)
    },
    start(source: AgendaClient, saved?: string) {
      client = source
      update({ workspace: saved ?? null })
      void synchronize(true)
      return () => {
        ++sequence
        cache.clear()
      }
    },
  }
}
