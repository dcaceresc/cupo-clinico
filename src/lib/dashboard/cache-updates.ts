import type { DashboardStore } from './controller.ts'
import { normalizePatientCode } from '../agenda-query.ts'
import { needsClockRefresh } from '../simulation-time.ts'
import { pageSize } from './elements.ts'
import { affected, affectedQueries, resourceOptions } from './query-keys.ts'
import type { Command } from './query-keys.ts'
import { appointmentGroup } from '../agenda-query.ts'
import type { AgendaRow, Resources, Outcome, Params } from './agenda-client.ts'

// Solo se modifica una página que ya contiene la cita y puede quedar completa.
export function updatePage(page: Resources['appointments'], original: AgendaRow, row: AgendaRow) {
  const previous = page.items.find(item => item.cita_id === row.cita_id)
  const from = appointmentGroup(original.estado)
  const to = appointmentGroup(row.estado)
  if (!previous) return from === to ? page : undefined
  const { pagination } = page
  if (from === to) return { ...page, items: page.items.map(item => (item === previous ? row : item)) }
  if (pagination.total > pagination.page * pagination.limit || (pagination.page > 1 && page.items.length === 1)) return
  const counts = { ...pagination.counts }
  counts[from]--
  counts[to]++
  return {
    items: page.items.filter(item => item !== previous),
    pagination: { ...pagination, counts, total: pagination.total - 1 },
  }
}

export function createCacheUpdates(store: DashboardStore) {
  const { cache, update } = store
  function prepareDetail(id: string, params: Params) {
    const page = resourceOptions(store.client, store.snapshot.workspace, 'appointments', params)
    const result = cache.getQueryData(page.queryKey)
    const row = result?.data.items.find(item => item.cita_id === id)
    if (!row || result?.meta?.version !== store.snapshot.version || cache.getQueryState(page.queryKey)?.isInvalidated)
      return
    cache.setQueryData(resourceOptions(store.client, store.snapshot.workspace, 'appointment', { id }).queryKey, {
      data: row,
      meta: result.meta,
    })
  }

  function copyTemplate(workspace: string) {
    // Una sesión nueva deriva de la plantilla. Reutilizar únicamente las vistas activas de esa versión.
    for (const query of cache.getQueryCache().findAll({ queryKey: [null], type: 'active' })) {
      const [, name, params] = query.queryKey
      if (query.state.data && !query.state.isInvalidated && name !== 'clock' && name !== 'session')
        cache.setQueryData([workspace, name, params], query.state.data, { updatedAt: query.state.dataUpdatedAt })
    }
  }

  async function applyResult(change: Command, result: Outcome, row: AgendaRow) {
    const { workspace, serverNow, version, clockView, pendingOffer, estado, newEvents } = result
    if (
      !workspace ||
      !clockView ||
      !estado ||
      !newEvents ||
      result.cita_id !== row.cita_id ||
      (result.offer && !pendingOffer) ||
      (pendingOffer && pendingOffer.cita_id !== row.cita_id) ||
      needsClockRefresh(clockView.clock, clockView.nextCloseAt, clockView.simulatedAt)
    )
      return false
    const id = row.cita_id
    const filters = affectedQueries(workspace, affected(change), change.action === 'transition' ? id : undefined)
    await cache.cancelQueries(filters)
    const meta = { version, serverNow }
    const updated = { ...row, estado }
    const events = resourceOptions(store.client, workspace, 'events', { id, page: 1, limit: pageSize })
    const history = cache.getQueryState(events.queryKey)
    const pages = cache
      .getQueryCache()
      .findAll({ queryKey: [workspace, 'appointments'] })
      .filter(
        query =>
          (workspace !== store.snapshot.workspace || query.getObserversCount() > 0) && !query.state.isInvalidated,
      )
    await cache.invalidateQueries({ ...filters, refetchType: 'none' })
    const detail = resourceOptions(store.client, workspace, 'appointment', { id })
    cache.setQueryData(detail.queryKey, { data: updated, meta })
    if (history?.data?.meta?.version === store.snapshot.version && !history.isInvalidated) {
      const { items, pagination } = history.data.data
      cache.setQueryData(events.queryKey, {
        meta,
        data: {
          items: [...newEvents, ...items].slice(0, pagination.limit),
          pagination: { ...pagination, total: pagination.total + newEvents.length },
        },
      })
    }
    for (const page of pages) {
      const params = page.queryKey[2] as Params
      const key = resourceOptions(store.client, workspace, 'appointments', params).queryKey
      const current = cache.getQueryData(key)
      if (current?.meta?.version !== store.snapshot.version) continue
      // Si el reemplazo puede entrar en el filtro, el servidor determina su posición y riesgo.
      if (
        change.action === 'reply' &&
        result.recovery === 'assigned' &&
        normalizePatientCode(change.patient).includes(normalizePatientCode(params.patient ?? ''))
      )
        continue
      const data = change.action === 'transition' ? updatePage(current.data, row, updated) : current.data
      if (data) cache.setQueryData(key, { data, meta })
    }
    if (change.action === 'reply' || pendingOffer) {
      const offers = resourceOptions(store.client, workspace, 'offers', {
        appointment: id,
        reply: 'pending',
        page: 1,
        limit: 1,
      })
      const items = pendingOffer ? [pendingOffer] : []
      cache.setQueryData(offers.queryKey, {
        data: { items, pagination: { page: 1, limit: 1, total: items.length } },
        meta,
      })
    }
    if (clockView.pendingCount === 0) {
      const slots = resourceOptions(store.client, workspace, 'slots', { page: 1, limit: pageSize })
      cache.setQueryData(slots.queryKey, {
        data: { items: [], pagination: { page: 1, limit: pageSize, total: 0 } },
        meta,
      })
    }
    if (pendingOffer) {
      // Solo con un cupo conocido se puede construir la página completa sin consultar su orden.
      if (clockView.pendingCount === 1) {
        const slots = resourceOptions(store.client, workspace, 'slots', { page: 1, limit: pageSize })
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
    }
    store.origin = serverNow - performance.now()
    update({ workspace, clock: clockView, version, error: '' })
    // Las demás vistas se revalidan sin bloquear el diálogo de la oferta.
    void cache.refetchQueries({
      ...filters,
      type: 'active',
      stale: true,
      predicate: query =>
        filters.predicate(query) &&
        !(change.action === 'transition' && change.status === 'cancelada' && query.queryKey[1] === 'events'),
    })
    return true
  }

  return { prepareDetail, copyTemplate, applyResult }
}
