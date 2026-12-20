import { useEffect, useRef } from 'react'
import type { AgendaRow } from '../../lib/dashboard/agenda-client.ts'
import type { Status } from '../../lib/agenda-types.ts'
import { statusLabels } from '../../lib/agenda.ts'
import { asDate } from '../../lib/dashboard/elements.ts'
import { IconButton } from '../ui/Button.tsx'

export function StatusPill({ status }: { status: Status }) {
  return (
    <span className={'pill ' + status}>
      <i />
      {statusLabels[status]}
    </span>
  )
}

interface Props {
  rows: AgendaRow[]
  onDetail: (id: string) => void
  onIntent?: (id: string) => void
}

export function AppointmentRows({ rows, onDetail, onIntent }: Props) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  function stop() {
    clearTimeout(timer.current)
  }
  useEffect(() => stop, [rows, onIntent])
  function anticipate(id: string) {
    stop()
    if (onIntent) timer.current = setTimeout(() => onIntent(id), 100)
  }

  if (!rows.length)
    return (
      <tr>
        <td colSpan={6} className="empty">
          Sin citas para este filtro.
        </td>
      </tr>
    )
  return rows.map(row => (
    <tr key={row.cita_id}>
      <td className="whitespace-nowrap font-bold tabular-nums">
        {row.fecha_hora.slice(11)}
        <small>
          {asDate(row.fecha_hora)} · {row.duracion_min} min
        </small>
      </td>
      <td>
        <strong>{row.paciente_id}</strong>
        {row.risk && <span className="risk-mark">Riesgo de inasistencia</span>}
      </td>
      <td>{row.especialidad}</td>
      <td>
        <strong>{row.profesional_id}</strong>
        <small>Box {row.box}</small>
      </td>
      <td>
        <StatusPill status={row.estado} />
      </td>
      <td>
        <IconButton
          action="detail"
          className="row-button"
          aria-haspopup="dialog"
          data-appointment={row.cita_id}
          aria-label={'Ver detalle de la cita ' + row.cita_id}
          onPointerEnter={() => anticipate(row.cita_id)}
          onPointerLeave={stop}
          onFocus={() => anticipate(row.cita_id)}
          onBlur={stop}
          onClick={() => {
            stop()
            onDetail(row.cita_id)
          }}
        />
      </td>
    </tr>
  ))
}
