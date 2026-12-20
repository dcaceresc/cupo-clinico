import { QueryClient } from '@tanstack/react-query'
import type { AgendaClient, Name, Params, Resources } from './agenda-client.ts'
import { reference, simulatedTime } from '../simulation-time.ts'
import { createCacheUpdates } from './cache-updates.ts'
import { createMutation } from './mutations.ts'
import { createSynchronization } from './synchronization.ts'
import { resourceOptions } from './query-keys.ts'
import { createPrefetch } from './prefetch.ts'

interface Snapshot {
  workspace: string | null
  version: number
  day: string
  clock?: Resources['clock']
  busy: boolean
  error: string
  revision: number
}

export interface DashboardStore {
  cache: QueryClient
  client: AgendaClient
  snapshot: Snapshot
  origin: number
  generation: number
  sequence: number
  pending?: { workspace?: string | null }
  update: (changes: Partial<Snapshot>) => void
}
export type DashboardController = ReturnType<typeof createDashboard>

export function createDashboard() {
  const cache = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        networkMode: 'always',
        structuralSharing: false,
      },
    },
  })

  const listeners = new Set<() => void>()
  let client: AgendaClient
  const store: DashboardStore = {
    cache,
    get client() {
      return client
    },
    snapshot: { workspace: null, version: 0, day: reference.slice(0, 10), busy: false, error: '', revision: 0 },
    origin: 0,
    generation: 0,
    sequence: 0,
    update(changes) {
      store.snapshot = { ...store.snapshot, ...changes }
      listeners.forEach(listener => listener())
    },
  }
  const now = () => (client?.offline ? Date.now() : store.origin + performance.now())
  const time = () => simulatedTime(store.snapshot.clock?.clock ?? undefined, now())
  const sync = createSynchronization(store)
  const updates = createCacheUpdates(store)
  const perform = createMutation(store, sync, updates)
  const prefetch = createPrefetch(store)
  return {
    cache,
    now,
    time,
    perform: (...args: Parameters<typeof perform>) => {
      prefetch.cancel()
      return perform(...args)
    },
    prepareDetail: updates.prepareDetail,
    intent: prefetch.intent,
    rememberWaiting: prefetch.rememberWaiting,
    cancelPrefetch: prefetch.cancel,
    get: () => store.snapshot,
    options: <K extends Name>(name: K, params: Params) =>
      resourceOptions(client, store.snapshot.workspace, name, params),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    selectDay: (day: string) => store.update({ day }),
    refresh(workspace?: string | null) {
      prefetch.cancel()
      return sync.refresh(workspace)
    },
    refreshFromTab(workspace?: string | null) {
      prefetch.cancel()
      return sync.refreshFromTab(workspace)
    },
    start(source: AgendaClient, saved?: string) {
      client = source
      store.update({ workspace: saved ?? null })
      void sync.synchronize(true)
      return () => {
        prefetch.cancel()
        ++store.sequence
        cache.clear()
      }
    },
  }
}
