import { useState } from 'react'
import { usePage } from '../../hooks/usePage.ts'
import { normalizePatientCode } from '../../lib/agenda-query.ts'
import { asDateTime } from '../../lib/dashboard/elements.ts'
import { Button } from '../ui/Button.tsx'
import type { AgendaView } from '../../lib/agenda-query.ts'
import { Pagination } from '../ui/Pagination.tsx'
import { Icon } from '../ui/Icon.tsx'

const replies = { pending: 'Pendiente', accepted: 'Aceptó', rejected: 'Rechazó', unanswered: 'No contestó', unavailable: 'Descartada' }
const normalizeSearch = (value: string) => normalizePatientCode(value).normalize('NFD').replace(/\p{M}/gu, '')

export function OfferHistory({ view, hidden }: { view: AgendaView, hidden: boolean }) {
  const [search, setSearch] = useState('')
  const [day, setDay] = useState('')
  const [reply, setReply] = useState('')
  const query = normalizeSearch(search)
  const offers = Object.entries(view.state.recoveries).flatMap(([id, row]) => row.offers.map(offer => [id, offer] as const))
    .filter(([, offer]) => offer.at.startsWith(day) && (!reply || offer.reply === reply))
    .filter(([id, offer]) => !query || [id, offer.paciente_id, replies[offer.reply]].some(value => normalizeSearch(value).includes(query)))
    .sort((a, b) => b[1].at.localeCompare(a[1].at))
  const { items, controls, reset } = usePage(offers)
  const empty = query || day || reply ? 'No hay ofertas que coincidan con los filtros.' : 'Todavía no hay ofertas.'

  return <div id="history-panel" role="tabpanel" aria-labelledby="history-tab" tabIndex={0} hidden={hidden}>
    <div id="history-filters" className="table-filters" role="group" onChange={reset} aria-label="Filtros de ofertas">
      <label className="relative min-w-0 grow basis-72">
        <Icon name="magnify" className="pointer-events-none absolute top-3 left-3 size-4 text-muted" />
        <input id="history-search" value={search} onChange={event => setSearch(event.target.value)} className="control w-full pl-9" type="search" autoComplete="off"
          aria-label="Buscar ofertas por cita, paciente o respuesta" placeholder="Buscar cita, paciente o respuesta" />
      </label>
      <label className="select-field"><select id="history-reply" value={reply} onChange={event => setReply(event.target.value)} aria-label="Respuesta de la oferta">
        <option value="">Todas las respuestas</option>
        {Object.entries(replies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label className="select-field">Fecha de la oferta
        <input id="history-day" type="date" value={day} onChange={event => setDay(event.target.value)} className="h-9 min-w-0 cursor-pointer bg-transparent text-sm font-medium text-ink" />
      </label>
      <Button id="history-clear" action="clearFilters" onClick={() => {
        setSearch('')
        setDay('')
        setReply('')
        reset()
      }} />
    </div>
    <div className="overflow-x-auto">
      <table aria-labelledby="history-tab">
        <thead><tr><th>Cita</th><th>Paciente</th><th>Ofrecida</th><th>Respuesta</th><th>Respondida</th></tr></thead>
        <tbody id="offer-history">
          {items.map(([id, row]) => <tr key={id + row.paciente_id}>
            <td>{id}</td><td>{row.paciente_id}</td><td>{asDateTime(row.at)}</td><td>{replies[row.reply]}</td>
            <td>{row.respondedAt ? asDateTime(row.respondedAt) : '—'}</td>
          </tr>)}
          {!items.length && <tr><td colSpan={5} className="empty">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
    <Pagination {...controls} empty="0 ofertas" prefix="history-" label="Paginación del historial de ofertas" />
  </div>
}
