import { useState } from 'react'
import type { Resources } from '../../lib/dashboard/agenda-client.ts'
import { Button } from '../ui/Button.tsx'
import { Dialog } from '../ui/Dialog.tsx'

interface Props {
  days: string[]
  view: Resources['clock']
  hasSession: boolean
  time: string
  busy: boolean
  error: string
  onDismiss: () => void
  onApply: (at: string, fresh: boolean) => void
}

export default function ClockDialog({ days, view, hasSession, time, busy, error, onDismiss, onApply }: Props) {
  const [date, setDate] = useState(time.slice(0, 10))
  const [hour, setHour] = useState(time.slice(11, 16))
  const [consent, setConsent] = useState<string>()
  const at = date + ' ' + hour
  const rewind = (hasSession || Boolean(view.clock)) && at < time.slice(0, 16)
  const confirmed = consent === at

  return (
    <Dialog id="clock-dialog" title="clock-heading" busy={busy} onDismiss={onDismiss}>
      <form
        id="clock-form"
        onSubmit={event => {
          event.preventDefault()
          if (!busy && (!rewind || confirmed)) onApply(at, rewind)
        }}
        className="p-6"
      >
        <h2 id="clock-heading" className="text-xl font-bold">
          Configurar simulación
        </h2>
        <p className="mt-2 text-sm text-muted">
          Al aceptar, la agenda mostrará el día elegido y el reloj avanzará en tiempo real. Si mantienes el minuto
          actual, se conservan los segundos.
        </p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <label className="grid gap-2 text-sm font-medium">
            Fecha
            <select
              className="control"
              id="clock-day"
              disabled={busy}
              value={date}
              onChange={event => setDate(event.target.value)}
            >
              {days.map(day => (
                <option key={day} value={day}>
                  {day.split('-').reverse().join('/')}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Hora
            <input
              className="control"
              id="clock-time"
              type="time"
              required
              disabled={busy}
              value={hour}
              onChange={event => setHour(event.target.value)}
            />
          </label>
        </div>
        <p id="clock-forward" className="callout mt-4" hidden={!rewind && (!view.nextCloseAt || at < view.nextCloseAt)}>
          Al terminar cada cita, la demo cancela las agendadas y registra la inasistencia de las confirmadas sin
          llegada.
        </p>
        <label id="clock-rewind" className="callout mt-4" hidden={!rewind}>
          <input
            id="clock-confirm"
            type="checkbox"
            disabled={busy}
            required={rewind}
            checked={confirmed}
            onChange={event => setConsent(event.target.checked ? at : undefined)}
          />
          Entiendo que al retroceder se reiniciará la demo y se limpiarán los filtros.
        </label>
        <p id="clock-feedback" className="feedback" role="status">
          {error}
        </p>
        <div className="mt-5 flex justify-end gap-3">
          <Button id="clock-cancel" action="cancel" disabled={busy} onClick={onDismiss} />
          <Button id="clock-apply" type="submit" disabled={busy} action="accepted" label="Aceptar" />
        </div>
      </form>
    </Dialog>
  )
}
