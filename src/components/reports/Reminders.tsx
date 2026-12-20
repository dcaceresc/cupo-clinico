import { TableSkeleton } from '../ui/Skeleton.tsx'
import { useState } from 'react'
import { usePage, useResource } from '../../hooks/useResource.ts'
import { QueryStatus } from '../ui/QueryStatus.tsx'
import { asDateTime } from '../../lib/dashboard/elements.ts'
import { Button } from '../ui/Button.tsx'
import { Pagination } from '../ui/Pagination.tsx'
import { PatientSearch } from '../ui/PatientSearch.tsx'

export default function Reminders() {
  const [search, setSearch] = useState('')
  const [day, setDay] = useState('')
  const [specialty, setSpecialty] = useState('')
  const specialties = useResource('specialties', { limit: 100 })
  const { query, controls, reset } = usePage('reminders', { patient: search, specialty, desde: day, hasta: day })
  const empty =
    search || specialty || day
      ? 'No hay recordatorios que coincidan con los filtros.'
      : 'Sin citas pendientes con riesgo registrado.'

  return (
    <div id="reminders-panel" role="tabpanel" aria-labelledby="reminders-tab" tabIndex={0}>
      <p className="px-5 pt-4 text-sm text-muted">
        Citas pendientes con riesgo de inasistencia, ordenadas por número de faltas y hora de cita.
      </p>
      <div
        id="reminders-filters"
        className="table-filters"
        role="group"
        onChange={reset}
        aria-label="Filtros de recordatorios"
      >
        <PatientSearch id="reminders-search" value={search} onChange={setSearch} />
        <label className="select-field">
          <select
            id="reminders-specialty"
            value={specialty}
            onChange={event => setSpecialty(event.target.value)}
            aria-label="Especialidad del recordatorio"
          >
            <option value="">Todas las especialidades</option>
            {specialties.data?.items
              .map(row => row.especialidad)
              .sort()
              .map(value => (
                <option key={value}>{value}</option>
              ))}
          </select>
        </label>
        <label className="select-field">
          Fecha de la cita
          <input
            id="reminders-day"
            type="date"
            value={day}
            onChange={event => setDay(event.target.value)}
            className="h-9 min-w-0 cursor-pointer bg-transparent text-sm font-medium text-ink"
          />
        </label>
        <Button
          id="reminders-clear"
          action="clearFilters"
          onClick={() => {
            setSearch('')
            setDay('')
            setSpecialty('')
            reset()
          }}
        />
      </div>
      <QueryStatus query={specialties} />
      <QueryStatus query={query} />
      <div className="overflow-x-auto">
        <table aria-labelledby="reminders-tab">
          <thead>
            <tr>
              <th>Paciente</th>
              <th>Cita</th>
              <th>Especialidad</th>
              <th>Faltas en 90 días</th>
            </tr>
          </thead>
          <tbody id="reminders" aria-busy={query.isPending}>
            {query.isPending && <TableSkeleton columns={4} />}
            {query.data?.items.map(row => (
              <tr key={row.paciente_id + row.fecha_hora}>
                <td>
                  <strong>{row.paciente_id}</strong>
                </td>
                <td>{asDateTime(row.fecha_hora)}</td>
                <td>{row.especialidad}</td>
                <td>{row.absences}</td>
              </tr>
            ))}
            {query.data && !query.data.items.length && (
              <tr>
                <td colSpan={4} className="empty">
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination
        {...controls}
        empty="0 recordatorios"
        prefix="reminders-"
        label="Paginación de recordatorios prioritarios"
      />
    </div>
  )
}
