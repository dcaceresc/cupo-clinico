import { TableSkeleton } from '../ui/Skeleton.tsx'
import { useState } from 'react'
import { usePage } from '../../hooks/useResource.ts'
import { QueryStatus } from '../ui/QueryStatus.tsx'
import { replyLabels as replies } from '../../lib/agenda-query.ts'
import { asDateTime } from '../../lib/dashboard/elements.ts'
import { Button } from '../ui/Button.tsx'
import { Pagination } from '../ui/Pagination.tsx'
import { Icon } from '../ui/Icon.tsx'

export default function OfferHistory() {
  const [search, setSearch] = useState('')
  const [day, setDay] = useState('')
  const [reply, setReply] = useState('')
  const { query, controls, reset } = usePage('offers', { search, reply, desde: day, hasta: day })
  const empty = search || day || reply ? 'No hay ofertas que coincidan con los filtros.' : 'Todavía no hay ofertas.'

  return (
    <div id="history-panel" role="tabpanel" aria-labelledby="history-tab" tabIndex={0}>
      <div id="history-filters" className="table-filters" role="group" onChange={reset} aria-label="Filtros de ofertas">
        <label className="relative min-w-0 grow basis-72">
          <Icon name="magnify" className="pointer-events-none absolute top-3 left-3 size-4 text-muted" />
          <input
            id="history-search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            className="control w-full pl-9"
            type="search"
            autoComplete="off"
            aria-label="Buscar ofertas por cita, paciente o respuesta"
            placeholder="Buscar cita, paciente o respuesta"
          />
        </label>
        <label className="select-field">
          <select
            id="history-reply"
            value={reply}
            onChange={event => setReply(event.target.value)}
            aria-label="Respuesta de la oferta"
          >
            <option value="">Todas las respuestas</option>
            {Object.entries(replies).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="select-field">
          Fecha de la oferta
          <input
            id="history-day"
            type="date"
            value={day}
            onChange={event => setDay(event.target.value)}
            className="h-9 min-w-0 cursor-pointer bg-transparent text-sm font-medium text-ink"
          />
        </label>
        <Button
          id="history-clear"
          action="clearFilters"
          onClick={() => {
            setSearch('')
            setDay('')
            setReply('')
            reset()
          }}
        />
      </div>
      <QueryStatus query={query} />
      <div className="overflow-x-auto">
        <table aria-labelledby="history-tab">
          <thead>
            <tr>
              <th>Cita</th>
              <th>Paciente</th>
              <th>Ofrecida</th>
              <th>Respuesta</th>
              <th>Respondida</th>
            </tr>
          </thead>
          <tbody id="offer-history" aria-busy={query.isPending}>
            {query.isPending && <TableSkeleton columns={5} />}
            {query.data?.items.map(row => (
              <tr key={row.id}>
                <td>{row.cita_id}</td>
                <td>{row.paciente_id}</td>
                <td>{asDateTime(row.at)}</td>
                <td>{replies[row.reply]}</td>
                <td>{row.respondedAt ? asDateTime(row.respondedAt) : '—'}</td>
              </tr>
            ))}
            {query.data && !query.data.items.length && (
              <tr>
                <td colSpan={5} className="empty">
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination {...controls} empty="0 ofertas" prefix="history-" label="Paginación del historial de ofertas" />
    </div>
  )
}
