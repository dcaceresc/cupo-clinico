import type { AgendaView } from '../../lib/agenda-query.ts'
import { asDate } from '../../lib/dashboard/elements.ts'
import { Button } from '../ui/Button.tsx'

export function SlotRows({ view, onOffer }: { view: AgendaView, onOffer: (id: string) => void }) {
  return view.slots.map(row => {
    const offer = view.state.recoveries[row.cita_id].offers.at(-1)!
    return <tr key={row.cita_id}>
      <td className="font-bold tabular-nums">{row.fecha_hora.slice(11)}<small>{asDate(row.fecha_hora)} · {row.duracion_min} min</small></td>
      <td><strong>{row.especialidad}</strong><small>{row.cita_id}</small></td>
      <td>{row.profesional_id}<small>Box {row.box}</small></td>
      <td><strong>{offer.paciente_id}</strong><small>Prioridad {offer.priority}</small></td>
      <td><Button action="offers" aria-haspopup="dialog" data-slot={row.cita_id} onClick={() => onOffer(row.cita_id)} /></td>
    </tr>
  })
}
