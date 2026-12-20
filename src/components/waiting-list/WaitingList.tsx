import { memo, useState } from 'react'
import { usePage } from '../../hooks/usePage.ts'
import { waitingOrder } from '../../lib/agenda.ts'
import { normalizePatientCode } from '../../lib/agenda-query.ts'
import { asDate } from '../../lib/dashboard/elements.ts'
import { Button } from '../ui/Button.tsx'
import type { AgendaView } from '../../lib/agenda-query.ts'
import { Pagination } from '../ui/Pagination.tsx'
import { PatientSearch } from '../ui/PatientSearch.tsx'

export const WaitingList = memo(function WaitingList({ view, hidden }: { view: AgendaView, hidden: boolean }) {
  const [center, setCenter] = useState('')
  const [search, setSearch] = useState('')
  const patient = normalizePatientCode(search)
  const { items, controls, reset } = usePage(view.state.waiting.filter(row =>
    (!center || row.centro_id === center) && normalizePatientCode(row.paciente_id).includes(patient)
  ).sort(waitingOrder))

  return <section className="panel schedule" id="waiting-view" aria-labelledby="waiting-title" hidden={hidden}>
    <h2 id="waiting-title" className="sr-only">Pacientes en espera</h2>
    <div id="waiting-filters" onChange={reset} className="table-filters">
      <PatientSearch id="waiting-search" value={search} onChange={setSearch} />
      <label className="select-field"><select id="center" value={center} onChange={event => setCenter(event.target.value)} aria-label="Filtrar por centro"><option value="">Todos los centros</option><option value="CEN-01">CEN-01 · Providencia</option><option value="CEN-02">CEN-02 · Ñuñoa</option></select></label>
      <Button id="waiting-clear" action="clearFilters" onClick={() => {
        setSearch('')
        setCenter('')
        reset()
      }} />
    </div>
    <div className="overflow-x-auto">
      <table aria-labelledby="waiting-title">
        <thead>
          <tr>
            <th scope="col">Fecha de ingreso</th>
            <th scope="col">Paciente</th>
            <th scope="col">Especialidad</th>
            <th scope="col">Centro</th>
            <th scope="col">Prioridad</th>
          </tr>
        </thead>
        <tbody id="waiting-rows">
          {items.map(row => <tr key={row.paciente_id + row.especialidad + row.centro_id}>
            <td className="whitespace-nowrap font-bold tabular-nums"><span className="block text-xs font-normal text-muted md:hidden">Ingreso</span>{asDate(row.fecha_ingreso)}</td>
            <td><strong>{row.paciente_id}</strong></td>
            <td>{row.especialidad}</td>
            <td>{row.centro_id}</td>
            <td><span className={'pill priority-' + row.prioridad.toLowerCase()}><i />{row.prioridad}</span></td>
          </tr>)}
          {!items.length && <tr><td colSpan={5} className="empty">No hay pacientes en espera que coincidan con los filtros.</td></tr>}
        </tbody>
      </table>
    </div>
    <Pagination prefix="waiting-" label="Paginación de la lista de espera" empty="0 pacientes" {...controls} />
  </section>
})
