import { pageSize } from '../../lib/dashboard/elements.ts'
import { TableSkeleton } from '../ui/Skeleton.tsx'
import { usePage } from '../../hooks/useResource.ts'
import { Pagination } from '../ui/Pagination.tsx'
import { QueryStatus } from '../ui/QueryStatus.tsx'
import { asDate } from '../../lib/dashboard/elements.ts'
import { Button } from '../ui/Button.tsx'

export function SlotRows({ onOffer, count }: { count: number; onOffer: (id: string) => void }) {
  const { query, controls } = usePage('slots', {})
  return (
    <div id="available-slots" className="overflow-x-auto">
      <QueryStatus query={query} />
      <table aria-label="Cupos disponibles">
        <thead>
          <tr>
            <th>Fecha y hora</th>
            <th>Especialidad</th>
            <th>Profesional / Box</th>
            <th>Oferta pendiente</th>
            <th>
              <span className="sr-only">Acción</span>
            </th>
          </tr>
        </thead>
        <tbody id="slot-rows" aria-busy={query.isPending}>
          {query.isPending && <TableSkeleton columns={5} rows={Math.min(count, pageSize)} />}
          {query.data?.items.map(row => (
            <tr key={row.cita_id}>
              <td className="font-bold tabular-nums">
                {row.fecha_hora.slice(11)}
                <small>
                  {asDate(row.fecha_hora)} · {row.duracion_min} min
                </small>
              </td>
              <td>
                <strong>{row.especialidad}</strong>
                <small>{row.cita_id}</small>
              </td>
              <td>
                {row.profesional_id}
                <small>Box {row.box}</small>
              </td>
              <td>
                <strong>{row.paciente_id}</strong>
                <small>Prioridad {row.priority}</small>
              </td>
              <td>
                <Button
                  action="offers"
                  aria-haspopup="dialog"
                  data-slot={row.cita_id}
                  onClick={() => onOffer(row.cita_id)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pagination {...controls} prefix="slots-" label="Paginación de cupos" empty="0 cupos" />
    </div>
  )
}
