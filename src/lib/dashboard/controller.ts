import { QueryClient, queryOptions } from '@tanstack/react-query'
import type { AgendaClient, AgendaRow, Change, Name, Outcome, Params, Resources } from './agenda-client.ts'
import { pageSize } from './elements.ts'
import { ApiError } from './agenda-client.ts'
import { needsClockRefresh, reference, simulatedTime } from '../simulation-time.ts'
import { publishChange, restoreWorkspace, saveWorkspace } from './workspace.ts'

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

export function resourceOptions<K extends Name>(
  client: AgendaClient,
  key: string | null,
  name: K,
  params: Params = {},
) {
  const staleTime = freshness[name]
  return queryOptions({
    queryKey: [key, name, params] as const,
    queryFn: ({ signal }) => client.read(key, name, params, signal),
    staleTime,
    gcTime: Math.max(staleTime, 5 * minute),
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
  let client: AgendaClient
  let snapshot: Snapshot = {
    workspace: null,
    version: 0,
    day: reference.slice(0, 10),
    busy: false,
    error: '',
    revision: 0,
  }
  let origin = 0
  let sequence = 0
  let generation = 0
  let pending: { workspace?: string | null } | undefined
  const listeners = new Set<() => void>()
  const now = () => (client?.offline ? Date.now() : origin + performance.now())
  const time = () => simulatedTime(snapshot.clock?.clock ?? undefined, now())

  function update(changes: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...changes }
    listeners.forEach(listener => listener())
  }

  function affectedQueries(workspace: string | null, names: Name[], id?: string) {
    return {
      predicate: ({ queryKey: [key, name, params] }: { queryKey: readonly unknown[] }) =>
        key === workspace &&
        names.includes(name as Name) &&
        (!id || (name !== 'appointment' && name !== 'events') || (params as Params).id === id),
    }
  }

  async function invalidate(names: Name[], id?: string) {
    const filters = affectedQueries(snapshot.workspace, names, id)
    // También puede estar en vuelo la primera lectura de una página, todavía sin datos en caché.
    await cache.cancelQueries(filters)
    await cache.invalidateQueries(filters)
  }

  function switchSession(workspace: string | null) {
    ++sequence
    cache.clear()
    generation = 0
    update({
      workspace,
      clock: undefined,
      version: 0,
      day: reference.slice(0, 10),
      revision: snapshot.revision + 1,
      error: '',
    })
  }

  async function synchronize(initial = false, change?: Command, fresh = false, result?: Outcome) {
    const token = ++sequence
    const key = result?.workspace ?? snapshot.workspace
    const switched = key !== snapshot.workspace
    const previousDay = snapshot.clock?.simulatedAt.slice(0, 10) ?? reference.slice(0, 10)
    const load = <K extends 'clock' | 'session'>(name: K) => cache.query(resourceOptions(client, key, name))
    try {
      // No descontar del reloj el tiempo que tarda una lectura de sesión más lenta.
      const readClock = async () => ({ response: await load('clock'), received: performance.now() })
      const [reading, session] = await Promise.all([readClock(), initial ? load('session') : undefined])
      if (token !== sequence) return
      const { response: clock, received } =
        session && session.data.version > reading.response.meta!.version ? await readClock() : reading
      if (token !== sequence) return
      const { serverNow, version, generation: currentGeneration = 0 } = clock.meta!
      origin = serverNow - received
      const reset = fresh || (!initial && currentGeneration !== generation)
      generation = currentGeneration
      if (reset && !fresh) cache.clear()
      const follow = reset || snapshot.day === previousDay || change?.action === 'clock'
      const day = follow ? clock.data.simulatedAt.slice(0, 10) : snapshot.day
      const external = version !== (result?.version ?? snapshot.version)
      const previous = snapshot.clock
      const expired = previous && needsClockRefresh(previous.clock, previous.nextCloseAt, clock.data.simulatedAt)
      update({
        workspace: key,
        clock: clock.data,
        version,
        day,
        error: '',
        revision: snapshot.revision + Number(reset),
      })
      if (!initial && !reset && !switched) {
        if (external || expired) await invalidate(dynamic)
        else if (change) await invalidate(affected(change), change.action === 'transition' ? change.id : undefined)
      }
    } catch (error) {
      if (token !== sequence) return
      if (key && error instanceof ApiError && ['invalidSession', 'missingSession'].includes(error.code)) {
        if (restoreWorkspace() === key) saveWorkspace()
        switchSession(null)
        await synchronize(true)
      } else {
        // Una escritura aceptada sigue siendo válida aunque falle la lectura posterior.
        if (result) {
          update({
            workspace: key,
            version: result.version,
            revision: snapshot.revision + Number(fresh),
            day: change?.action === 'clock' ? change.at.slice(0, 10) : snapshot.day,
          })
          await invalidate(dynamic)
        }
        update({ error: error instanceof ApiError ? error.message : 'No se pudo sincronizar la agenda.' })
      }
    }
  }

  async function refresh(workspace?: string | null) {
    if (snapshot.busy) {
      if (!pending || workspace !== undefined) pending = { workspace }
      return
    }
    if (workspace !== undefined && workspace !== snapshot.workspace) switchSession(workspace)
    await synchronize(!snapshot.clock)
  }

  function refreshFromTab(workspace?: string | null) {
    // Un aviso de escritura puede llegar durante una lectura de la versión anterior.
    if (!snapshot.busy) void cache.cancelQueries({ queryKey: [snapshot.workspace, 'clock'] })
    return refresh(workspace)
  }

  function prefetchHistory(id: string) {
    if (client.offline || snapshot.busy || !snapshot.clock || document.hidden) return
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (connection?.saveData || cache.isFetching({ queryKey: [snapshot.workspace, 'events'] }) >= 2) return
    void cache
      .query(resourceOptions(client, snapshot.workspace, 'events', { id, page: 1, limit: pageSize }))
      .catch(() => undefined)
  }

  function prepareDetail(id: string, params: Params) {
    const page = resourceOptions(client, snapshot.workspace, 'appointments', params)
    const result = cache.getQueryData(page.queryKey)
    const row = result?.data.items.find(item => item.cita_id === id)
    if (!row || result?.meta?.version !== snapshot.version || cache.getQueryState(page.queryKey)?.isInvalidated) return
    cache.setQueryData(resourceOptions(client, snapshot.workspace, 'appointment', { id }).queryKey, {
      data: row,
      meta: result.meta,
    })
  }

  async function showOffer(change: Command, result: Outcome, row: AgendaRow) {
    const { workspace, serverNow, version, clockView, pendingOffer } = result
    if (
      !workspace ||
      !clockView ||
      !pendingOffer ||
      pendingOffer.cita_id !== row.cita_id ||
      needsClockRefresh(clockView.clock, clockView.nextCloseAt, clockView.simulatedAt)
    )
      return false
    const id = row.cita_id
    const filters = affectedQueries(workspace, affected(change), id)
    // Cancelar las lecturas anteriores antes de publicar la versión confirmada.
    await cache.cancelQueries(filters)
    await cache.invalidateQueries({ ...filters, refetchType: 'none' })
    const meta = { version, serverNow }
    const detail = resourceOptions(client, workspace, 'appointment', { id })
    const offers = resourceOptions(client, workspace, 'offers', {
      appointment: id,
      reply: 'pending',
      page: 1,
      limit: 1,
    })
    cache.setQueryData(detail.queryKey, { data: { ...row, estado: 'cancelada' }, meta })
    cache.setQueryData(offers.queryKey, {
      data: { items: [pendingOffer], pagination: { page: 1, limit: 1, total: 1 } },
      meta,
    })
    // Solo con un cupo conocido se puede construir la página completa sin consultar su orden.
    if (clockView.pendingCount === 1) {
      const slots = resourceOptions(client, workspace, 'slots', { page: 1, limit: pageSize })
      const { cita_id, fecha_hora, especialidad, box, profesional_id, duracion_min, centro_id } = row
      const { paciente_id, priority } = pendingOffer
      const item = {
        cita_id,
        fecha_hora,
        especialidad,
        box,
        profesional_id,
        duracion_min,
        centro_id,
        paciente_id,
        priority,
      }
      cache.setQueryData(slots.queryKey, {
        data: { items: [item], pagination: { page: 1, limit: pageSize, total: 1 } },
        meta,
      })
    } else {
      cache.removeQueries({ queryKey: [workspace, 'slots'], type: 'inactive' })
    }
    origin = serverNow - performance.now()
    update({ workspace, clock: clockView, version, error: '' })
    // Las demás vistas se revalidan sin bloquear el diálogo de la oferta.
    void cache.refetchQueries({
      ...filters,
      type: 'active',
      stale: true,
      predicate: query => filters.predicate(query) && query.queryKey[1] !== 'events',
    })
    return true
  }

  async function perform(change: Command, fresh = false) {
    if (snapshot.busy || !snapshot.clock) return
    ++sequence
    update({ busy: true, error: '' })
    let saved: Outcome | undefined
    try {
      await cache.cancelQueries({ queryKey: [snapshot.workspace, 'clock'] })
      const row =
        change.action !== 'clock'
          ? cache.getQueryData(resourceOptions(client, snapshot.workspace, 'appointment', { id: change.id }).queryKey)
              ?.data
          : undefined
      const result = await client.write(snapshot.workspace, { ...change, version: snapshot.version }, fresh)
      if (fresh || result.workspace !== snapshot.workspace) {
        if (!client.offline) saveWorkspace(result.workspace ?? undefined)
        await cache.cancelQueries()
        cache.clear()
      } else if (result.workspace && !client.offline) {
        publishChange(result.workspace, result.version)
      }
      if (!row || pending || !result.pendingOffer || !(await showOffer(change, result, row))) {
        await synchronize(false, change, fresh, result)
      }
      saved = result
    } catch (error) {
      await synchronize()
      update({ error: error instanceof ApiError ? error.message : 'No se pudo guardar el cambio. Revisa la conexión.' })
    } finally {
      update({ busy: false })
      if (pending) {
        const next = pending
        pending = undefined
        await refresh(next.workspace)
      }
    }
    // No abrir diálogos con el resultado de la sesión que se acaba de abandonar.
    if (saved?.workspace === snapshot.workspace && (saved.generation ?? 0) === generation) return saved
  }

  return {
    cache,
    now,
    time,
    perform,
    prepareDetail,
    prefetchHistory,
    get: () => snapshot,
    options: <K extends Name>(name: K, params: Params) => resourceOptions(client, snapshot.workspace, name, params),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    selectDay: (day: string) => update({ day }),
    refresh,
    refreshFromTab,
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
