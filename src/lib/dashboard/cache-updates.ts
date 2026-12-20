import { appointmentGroup } from '../agenda-query.ts'
import type { AgendaRow, Resources } from './agenda-client.ts'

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
