import { DetailSkeleton } from '../ui/Skeleton.tsx'
import { useEffect, useRef, useState } from 'react'
import type { Outcome } from '../../lib/dashboard/agenda-client.ts'
import { useResource } from '../../hooks/useResource.ts'
import { QueryStatus } from '../ui/QueryStatus.tsx'
import type { Reply } from '../../lib/agenda-types.ts'
import type { DashboardController } from '../../lib/dashboard/controller.ts'
import { asDate } from '../../lib/dashboard/elements.ts'
import { Button, IconButton } from '../ui/Button.tsx'
import { Dialog } from '../ui/Dialog.tsx'
import { Icon } from '../ui/Icon.tsx'
import { ClockCaption } from '../simulation/Clock.tsx'

interface Props {
  id: string
  time: string
  controller: DashboardController
  busy: boolean
  onDismiss: (reason?: 'expired' | 'updated') => void
  onReply: (patient: string, result: Outcome) => void
}

export default function OfferDialog({ id, time, busy, controller, onDismiss, onReply }: Props) {
  const [feedback, setFeedback] = useState('')
  const title = useRef<HTMLHeadingElement>(null)
  const detail = useResource('appointment', { id })
  const pending = useResource('offers', { appointment: id, reply: 'pending', page: 1, limit: 1 })
  const row = detail.data
  const offer = pending.data?.items[0]
  useEffect(() => {
    title.current?.focus()
  }, [offer?.paciente_id])
  useEffect(() => {
    if (!busy && row && pending.data && !offer) onDismiss(time >= row.fecha_hora ? 'expired' : 'updated')
  }, [busy, row, time, pending.data, offer, onDismiss])

  async function respond(reply: Reply) {
    if (!offer) return
    setFeedback('')
    const result = await controller.perform({ action: 'reply', id, reply, patient: offer.paciente_id })
    if (result) onReply(offer.paciente_id, result)
    else setFeedback(controller.get().error || 'No se pudo registrar la respuesta. Revisa la hora de la oferta.')
  }

  return (
    <Dialog id="offer-dialog" title="offers-title" busy={busy} onDismiss={onDismiss}>
      <div className="detail-header">
        <h2 id="offers-title" tabIndex={-1} ref={title}>
          Gestión de cupos
        </h2>
        <IconButton
          action="close"
          id="close-offer"
          label="Cerrar ofertas"
          disabled={busy}
          onClick={() => onDismiss()}
        />
      </div>
      <div className="px-5 pb-5">
        <QueryStatus query={detail} />
        <QueryStatus query={pending} />
        {busy || detail.isPending || pending.isPending ? (
          <DetailSkeleton offer message={busy ? 'Registrando respuesta…' : 'Cargando oferta del cupo…'} />
        ) : (
          row &&
          offer && (
            <div id="offers">
              <div className="flex items-center gap-3 py-4">
                <span className="metric-icon">
                  <Icon name="clock-outline" />
                </span>
                <div>
                  <strong>
                    {asDate(row.fecha_hora)} · {row.fecha_hora.slice(11)} · {row.especialidad}
                  </strong>
                  <small>
                    {id} · Box {row.box} · {row.duracion_min} min
                  </small>
                </div>
              </div>
              <div className="callout" role="status">
                <strong>Oferta en curso · {offer.paciente_id}</strong>
                <p>
                  Prioridad {offer.priority.toLowerCase()} · Ingreso {asDate(offer.entered)}
                </p>
              </div>
              <ClockCaption time={time} />
              <div className="reply-actions">
                {(['rejected', 'unanswered', 'accepted'] as const).map(reply => (
                  <Button
                    key={reply}
                    action={reply}
                    data-reply={reply}
                    disabled={busy}
                    onClick={() => respond(reply)}
                  />
                ))}
              </div>
            </div>
          )
        )}
        <p className="feedback" role="status" id="offer-feedback">
          {feedback}
        </p>
        <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-xs text-muted">Puedes retomar la oferta en Cupos disponibles.</p>
          <Button id="cancel-offer" action="cancel" disabled={busy} onClick={() => onDismiss()} />
        </div>
      </div>
    </Dialog>
  )
}
