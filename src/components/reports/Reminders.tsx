import { useState } from 'react'
import { usePage } from '../../hooks/usePage.ts'
import { normalizePatientCode } from '../../lib/agenda-query.ts'
import { asDateTime } from '../../lib/dashboard/elements.ts'
import { Button } from '../ui/Button.tsx'
import type { AgendaView } from '../../lib/agenda-query.ts'
import { Pagination } from '../ui/Pagination.tsx'
import { PatientSearch } from '../ui/PatientSearch.tsx'

export function Reminders({ view, hidden }: { view: AgendaView, hidden: boolean }) {
  const [search, setSearch] = useState('')
  const [day, setDay] = useState('')
  const [specialty, setSpecialty] = useState('')
  const patient = normalizePatientCode(search)
  const filtered = view.report.reminders.filter(row =>
    (!patient || normalizePatientCode(row.paciente_id).includes(patient))
    && (!specialty || row.especialidad === specialty)
    && row.fecha_hora.startsWith(day))
  const { items, controls, reset } = usePage(filtered)
  const empty = patient || specialty || day ? 'No hay recordatorios que coincidan con los filtros.' : 'Sin citas pendientes con riesgo registrado.'

  return <div id="reminders-panel" role="tabpanel" aria-labelledby="reminders-tab" tabIndex={0} hidden={hidden}>
    <p className="px-5 pt-4 text-sm text-muted">Citas pendientes con riesgo de inasistencia, ordenadas por número de faltas y hora de cita.</p>
    <div id="reminders-filters" className="table-filters" role="group" onChange={reset} aria-label="Filtros de recordatorios">
      <PatientSearch id="reminders-search" value={search} onChange={setSearch} />
      <label className="select-field"><select id="reminders-specialty" value={specialty} onChange={event => setSpecialty(event.target.value)} aria-label="Especialidad del recordatorio">
        <option value="">Todas las especialidades</option>
        {view.filters.specialty.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label className="select-field">Fecha de la cita
        <input id="reminders-day" type="date" value={day} onChange={event => setDay(event.target.value)} className="h-9 min-w-0 cursor-pointer bg-transparent text-sm font-medium text-ink" />
      </label>
      <Button id="reminders-clear" action="clearFilters" onClick={() => {
        setSearch('')
        setDay('')
        setSpecialty('')
        reset()
      }} />
    </div>
    <div className="overflow-x-auto">
      <table aria-labelledby="reminders-tab">
        <thead><tr><th>Paciente</th><th>Cita</th><th>Especialidad</th><th>Faltas en 90 días</th></tr></thead>
        <tbody id="reminders">
          {items.map(row => <tr key={row.paciente_id + row.fecha_hora}>
            <td><strong>{row.paciente_id}</strong></td><td>{asDateTime(row.fecha_hora)}</td>
            <td>{row.especialidad}</td><td>{row.absences}</td>
          </tr>)}
          {!items.length && <tr><td colSpan={4} className="empty">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
    <Pagination {...controls} empty="0 recordatorios" prefix="reminders-" label="Paginación de recordatorios prioritarios" />
  </div>
}
