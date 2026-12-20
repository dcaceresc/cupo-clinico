import { DetailSkeleton, Skeleton } from '../ui/Skeleton.tsx'
import { useState } from 'react'
import type { NextStatus } from '../../lib/agenda-types.ts'
import type { Outcome } from '../../lib/dashboard/agenda-client.ts'
import { usePage, useResource } from '../../hooks/useResource.ts'
import { QueryStatus } from '../ui/QueryStatus.tsx'
import { Pagination } from '../ui/Pagination.tsx'
import type { DashboardController } from '../../lib/dashboard/controller.ts'
import { automaticCloseTime, earliestAction, manualAbsenceStart, routes } from '../../lib/agenda.ts'
import { buttons } from '../../lib/button-config.ts'
import { asDate, asDateTime } from '../../lib/dashboard/elements.ts'
import { Button, IconButton } from '../ui/Button.tsx'
import { Dialog } from '../ui/Dialog.tsx'
import { ClockCaption } from '../simulation/Clock.tsx'
import { StatusPill } from './AppointmentRows.tsx'

interface Props {
  id: string
  onDismiss: () => void
  time: string
  busy: boolean
  controller: DashboardController
  onCancel: (id: string, recovery: Outcome['recovery']) => void
}

export default function AppointmentDetail({ id, onDismiss: close, time, busy, controller, onCancel }: Props) {
  const [saving, setSaving] = useState<{ status: NextStatus; actions: NextStatus[] }>()
  // La vista provisional se descarta al resolver la petición. La caché conserva el último estado confirmado.
  const provisional = saving && ['confirmada', 'llego', 'cancelada'].includes(saving.status) ? saving.status : undefined
  const [feedback, setFeedback] = useState('')
  const detail = useResource('appointment', { id })
  const { query: history, controls } = usePage('events', { id })
  const row = detail.data
  const statuses = row ? (routes[row.estado] ?? []) : []
  const minimum = row ? earliestAction({ events: history.data?.items ?? [], recoveries: {} }, row) : ''
  const closeAt = row ? automaticCloseTime(row) : null

  async function transition(status: NextStatus) {
    setSaving({ status, actions: statuses })
    setFeedback('')
    const result = await controller.perform({ action: 'transition', id, status })
    setSaving(undefined)
    if (!result) {
      setFeedback(controller.get().error || 'El estado de la cita o el horario no permite este cambio.')
    } else if (status === 'cancelada') {
      close()
      onCancel(id, result.recovery)
    } else setFeedback('Cita actualizada.')
  }

  return (
    <Dialog id="appointment-detail" title="detail-title" busy={busy} onDismiss={close}>
      <div className="detail-header">
        <h2 id="detail-title">Detalle de cita</h2>
        <IconButton action="close" label="Cerrar detalle" disabled={busy} onClick={close} />
      </div>
      <div id="detail">
        <QueryStatus query={detail} />
        {detail.isPending && (
          <div className="px-6">
            <DetailSkeleton message="Cargando detalle de cita…" />
          </div>
        )}
        {row && (
          <div className="detail-body p-6">
            <p className="eyebrow">
              {row.cita_id} · {row.centro_id}
            </p>
            <h3>{row.especialidad}</h3>
            <p>
              {asDate(row.fecha_hora)} · {row.fecha_hora.slice(11)} · Box {row.box} · {row.paciente_id}
            </p>
            {saving ? (
              <div role="status" className="flex items-center gap-2 text-sm font-semibold text-accent">
                {provisional && <StatusPill status={provisional} />}
                <span>
                  {saving.status === 'cancelada' ? 'Cancelando cita…' : 'Actualizando cita…'} Pendiente de confirmación.
                </span>
              </div>
            ) : (
              <StatusPill status={row.estado} />
            )}
            {row.risk && (
              <p className="callout late">
                <strong>Riesgo de inasistencia</strong>
                <br />
                Dos o más faltas en los últimos 90 días.
              </p>
            )}
            {saving ? (
              <div className="detail-actions">
                <Skeleton className="mb-3 h-11 w-full" />
                {saving.actions.map(status => (
                  <Skeleton key={status} className="h-10 w-full" />
                ))}
              </div>
            ) : (
              statuses.length > 0 && (
                <>
                  <ClockCaption time={time} />
                  <div className="detail-actions">
                    {statuses.map(status => {
                      const limit = status === 'no_asistio' ? manualAbsenceStart(row) : minimum
                      return (
                        <Button
                          key={status}
                          action={status}
                          data-status={status}
                          label={time < limit ? buttons[status].label + ' desde ' + asDateTime(limit) : undefined}
                          disabled={
                            busy ||
                            !history.data ||
                            time < minimum ||
                            time < limit ||
                            (closeAt !== null && time >= closeAt)
                          }
                          onClick={() => transition(status)}
                        />
                      )
                    })}
                  </div>
                </>
              )
            )}
            <p className="feedback" role="status">
              {feedback}
            </p>
            <QueryStatus query={history} />
            {(saving || history.isPending) && <Skeleton className="mt-4 h-4 w-44" />}
            {!saving && history.data && (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-bold">Historial de la cita</summary>
                {history.data.items.map((item, index) => (
                  <p className="mt-2" key={index}>
                    {asDateTime(item.at)} · {item.label}. {item.detail}
                  </p>
                ))}
                {!history.data.items.length && <p>Sin movimientos registrados.</p>}
                {controls.total > history.data.pagination.limit && (
                  <Pagination {...controls} prefix="events-" label="Historial de cita" empty="0 movimientos" />
                )}
              </details>
            )}
          </div>
        )}
      </div>
      <div className="flex justify-end border-t border-line px-6 py-4">
        <Button action="close" disabled={busy} onClick={close} />
      </div>
    </Dialog>
  )
}
