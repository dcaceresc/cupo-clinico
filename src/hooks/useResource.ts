import { createContext, useContext, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { DashboardController } from '../lib/dashboard/controller.ts'
import type { Name, Params } from '../lib/dashboard/agenda-client.ts'
import { pageSize } from '../lib/dashboard/elements.ts'

export const DashboardContext = createContext<DashboardController | null>(null)

export function useResource<K extends Name>(name: K, params: Params = {}, enabled = true) {
  const controller = useContext(DashboardContext)!
  return useQuery({
    ...controller.options(name, params),
    enabled: enabled && Boolean(controller.get().clock),
    placeholderData: (previous, query) =>
      name === 'appointments' && query?.queryKey[0] === controller.get().workspace ? previous : undefined,
    select: result => result.data,
  })
}

export function useDebounced(value: string) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), value ? 200 : 0)
    return () => clearTimeout(timer)
  }, [value])
  return settled
}

export function usePage<K extends 'waiting' | 'reminders' | 'offers' | 'slots' | 'events'>(name: K, params: Params) {
  const [page, setPage] = useState(1)
  const input = params.patient ?? params.search ?? ''
  const search = useDebounced(input)
  const query = useResource(name, { ...params, page, limit: pageSize }, search === input)
  const pagination = query.data?.pagination
  return {
    query,
    reset: () => setPage(1),
    controls: {
      page: pagination?.page ?? page,
      total: pagination?.total ?? 0,
      onChange: setPage,
      busy: query.isPending,
    },
  }
}
