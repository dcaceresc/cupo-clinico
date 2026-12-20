import { TableSkeleton } from '../ui/Skeleton.tsx'
import { useState } from 'react'
import { usePage, useResource } from '../../hooks/useResource.ts'
import { QueryStatus } from '../ui/QueryStatus.tsx'
import { asDate } from '../../lib/dashboard/elements.ts'
import { Button } from '../ui/Button.tsx'
import { Pagination } from '../ui/Pagination.tsx'
import { PatientSearch } from '../ui/PatientSearch.tsx'

export default function WaitingList() {
  const [center, setCenter] = useState('')
  const [search, setSearch] = useState('')
  const centers = useResource('centers', { limit: 100 })
  const { query, controls, reset } = usePage('waiting', { center, patient: search })
  return (
    <section className="panel schedule" id="waiting-view" aria-labelledby="waiting-title">
      <h2 id="waiting-title" className="sr-only">
        Pacientes en espera
      </h2>
      <div id="waiting-filters" onChange={reset} className="table-filters">
        <PatientSearch id="waiting-search" value={search} onChange={setSearch} />
        <label className="select-field">
          <select
            id="center"
            value={center}
            onChange={event => setCenter(event.target.value)}
            aria-label="Filtrar por centro"
          >
            <option value="">Todos los centros</option>
            {centers.data?.items.map(row => (
              <option key={row.centro_id} value={row.centro_id}>
                {row.centro_id} ·{' '}
                {row.centro_id === 'CEN-01' ? 'Providencia' : row.centro_id === 'CEN-02' ? 'Ñuñoa' : row.nombre}
              </option>
            ))}
          </select>
        </label>
        <Button
          id="waiting-clear"
          action="clearFilters"
          onClick={() => {
            setSearch('')
            setCenter('')
            reset()
          }}
        />
      </div>
      <QueryStatus query={centers} />
      <QueryStatus query={query} />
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
          <tbody id="waiting-rows" aria-busy={query.isPending}>
            {query.isPending && <TableSkeleton columns={5} />}
            {query.data?.items.map(row => (
              <tr key={row.paciente_id + row.especialidad + row.centro_id}>
                <td className="whitespace-nowrap font-bold tabular-nums">
                  <span className="block text-xs font-normal text-muted md:hidden">Ingreso</span>
                  {asDate(row.fecha_ingreso)}
                </td>
                <td>
                  <strong>{row.paciente_id}</strong>
                </td>
                <td>{row.especialidad}</td>
                <td>{row.centro_id}</td>
                <td>
                  <span className={'pill priority-' + row.prioridad.toLowerCase()}>
                    <i />
                    {row.prioridad}
                  </span>
                </td>
              </tr>
            ))}
            {query.data && !query.data.items.length && (
              <tr>
                <td colSpan={5} className="empty">
                  No hay pacientes en espera que coincidan con los filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination prefix="waiting-" label="Paginación de la lista de espera" empty="0 pacientes" {...controls} />
    </section>
  )
}
