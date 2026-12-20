import type { QueryClient } from '@tanstack/react-query'
import { queryOptions } from '@tanstack/react-query'
import type { AgendaClient, Change, Name, Params, Meta } from './agenda-client.ts'

const minute = 60_000
const hour = 60 * minute
const freshness: Record<Name, number> = {
  session: 0,
  clock: 0,
  appointments: 30_000,
  waiting: 30_000,
  slots: 30_000,
  metrics: 30_000,
  reminders: 30_000,
  appointment: 5_000,
  events: minute,
  offers: minute,
  specialties: 24 * hour,
  professionals: hour,
  boxes: hour,
  centers: hour,
}
export const dynamic: Name[] = [
  'appointments',
  'appointment',
  'events',
  'offers',
  'slots',
  'reminders',
  'metrics',
  'waiting',
]
export type Command = { [K in Change['action']]: Omit<Extract<Change, { action: K }>, 'version'> }[Change['action']]

export function affected(change: Command): Name[] {
  if (change.action === 'clock') return dynamic.filter(name => name !== 'waiting')
  if (change.action === 'reply') return change.reply === 'accepted' ? dynamic : ['slots', 'offers', 'events', 'metrics']
  const names: Name[] = ['appointments', 'appointment', 'events', 'reminders']
  if (change.status === 'cancelada') names.push('slots', 'offers', 'metrics')
  if (change.status === 'no_asistio') names.push('metrics')
  return names
}

// La posición acelera la petición sin cambiar la identidad de la página en caché.
function waitingCursor(cache: QueryClient, workspace: string | null, params: Params) {
  const page = params.page ?? 1
  function adjacent(number: number) {
    const key = [workspace, 'waiting', { ...params, page: number }]
    const state = cache.getQueryState<{ meta?: Meta; data: { pagination: { page: number } } }>(key)
    if (!state?.isInvalidated && state?.data?.data.pagination?.page === number) return state.data.meta
  }
  return adjacent(page - 1)?.nextCursor ?? adjacent(page + 1)?.previousCursor
}

export function resourceOptions<K extends Name>(
  client: AgendaClient,
  key: string | null,
  name: K,
  params: Params = {},
) {
  const staleTime = freshness[name]
  return queryOptions({
    queryKey: [key, name, params] as const,
    queryFn: ({ signal, client: cache }) => {
      const cursor = name === 'waiting' && !client.offline ? waitingCursor(cache, key, params) : undefined
      return client.read(key, name, params, signal, cursor)
    },
    staleTime,
    gcTime: Math.max(staleTime, 5 * minute),
  })
}

export function affectedQueries(workspace: string | null, names: Name[], id?: string) {
  return {
    predicate: ({ queryKey: [key, name, params] }: { queryKey: readonly unknown[] }) =>
      key === workspace &&
      names.includes(name as Name) &&
      (!id || (name !== 'appointment' && name !== 'events') || (params as Params).id === id),
  }
}
