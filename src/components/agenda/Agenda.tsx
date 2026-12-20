import { memo, useState } from 'react'
import type { DashboardController } from '../../lib/dashboard/controller.ts'
import { emptyFilters } from '../../lib/dashboard/controller.ts'
import { pageSize } from '../../lib/dashboard/elements.ts'
import { AppointmentRows } from '../appointments/AppointmentRows.tsx'
import { SlotRows } from '../offers/SlotRows.tsx'
import { AgendaSkeleton } from './AgendaSkeleton.tsx'
import { Button, IconButton } from '../ui/Button.tsx'
import { Icon } from '../ui/Icon.tsx'
import { Pagination } from '../ui/Pagination.tsx'
import { PatientSearch } from '../ui/PatientSearch.tsx'

const groups = [['scheduled', 'Agendadas'], ['confirmed', 'Confirmadas y llegadas'], ['history', 'Historial']] as const

const selects = [
  ['specialty', 'Especialidad', 'Todas las especialidades'],
  ['professional', 'Profesional', 'Profesionales'],
  ['box', 'Box', 'Boxes'],
] as const

interface Props {
  days: string[]
  hidden: boolean
  controller: DashboardController
  snapshot: ReturnType<DashboardController['get']>
  onOffer: (id: string) => void
}

export const Agenda = memo(function Agenda({ days, hidden, controller, snapshot, onOffer }: Props) {
  const { view, filters, loading, skeleton, unavailable, busy } = snapshot
  const { refresh } = controller
  const [showSlots, setShowSlots] = useState(false)
  const index = days.indexOf(filters.day)
  const count = view?.slots.length ?? 0
  const slots = showSlots && count > 0
  if (showSlots && !count) setShowSlots(false)

  return <div className="workspace" id="agenda-view" hidden={hidden} inert={busy}>
    <section className="panel schedule" aria-labelledby="schedule-title">
      <h2 id="schedule-title" className="sr-only">Citas</h2>
      <div id="patient-filter" hidden={slots}>
        <div className="agenda-calendar" role="group" aria-label="Navegar por día">
          <label htmlFor="agenda-day" className="font-bold max-sm:sr-only">Día de la agenda</label>
          <IconButton id="previous-day" action="previous" label="Día anterior" disabled={index <= 0} onClick={() => refresh({ day: days[index - 1] })} />
          <input id="agenda-day" className="control" type="date" required
            min={days[0]} max={days.at(-1)} value={filters.day} onChange={event => {
              if (event.target.validity.valid) refresh({ day: event.target.value })
            }} />
          <IconButton id="next-day" action="next" label="Día siguiente" disabled={index >= days.length - 1} onClick={() => refresh({ day: days[index + 1] })} />
          <Button id="today" action="today" title="Volver al día simulado" onClick={() => refresh({ day: controller.time().slice(0, 10) })} />
        </div>
        <div id="agenda-filters" className="table-filters">
          <PatientSearch id="patient-search" value={filters.patient} onChange={patient => refresh({ patient })} />
          {selects.map(([field, label, placeholder]) => <label key={field} className="select-field">
            {field === 'specialty' && <Icon name="filter-outline" />}
            <select id={field} value={filters[field]} aria-label={label}
              onChange={event => refresh({ [field]: event.target.value })}>
              <option value="">{placeholder}</option>
              {view?.filters[field].map(value => <option key={value}>{value}</option>)}
            </select>
          </label>)}
          <Button id="agenda-clear" action="clearFilters" onClick={() => refresh(emptyFilters)} />
        </div>
      </div>
      <div className="border-b border-line px-4 pt-2 sm:px-6">
        <div className="appointment-groups" role="group" aria-label="Estado de las citas">
          {groups.map(([group, label]) => <button type="button" key={group} data-group={group}
            aria-pressed={!slots && filters.group === group} onClick={() => {
              setShowSlots(false)
              refresh({ group })
            }}>{label} <span>{view?.pagination.counts[group]}</span></button>)}
          <button type="button" id="slots-tab" aria-pressed={slots} aria-controls="available-slots" hidden={!count} onClick={() => setShowSlots(true)}>
            <Icon name="star" className="slot-star" />
            Cupos disponibles <span id="pending-count">{count}</span>
          </button>
        </div>
      </div>
      <div id="available-slots" className="overflow-x-auto" hidden={!slots}>
        <table aria-label="Cupos disponibles"><thead><tr><th>Fecha y hora</th><th>Especialidad</th><th>Profesional / Box</th><th>Oferta pendiente</th><th><span className="sr-only">Acción</span></th></tr></thead>
          <tbody id="slot-rows">{view && <SlotRows view={view} onOffer={onOffer} />}</tbody>
        </table>
      </div>
      <div id="appointments" hidden={slots}>
        <div className="overflow-x-auto">
          <table><thead><tr><th scope="col">Fecha y hora</th><th scope="col">Paciente</th><th scope="col">Especialidad</th><th scope="col">Profesional / Box</th><th scope="col">Estado</th><th scope="col"><span className="sr-only">Acción</span></th></tr></thead>
            <tbody id="rows" inert={loading} aria-busy={loading || undefined}>
              {skeleton ? Array.from({ length: pageSize }, (_, i) => <AgendaSkeleton key={i} />)
                : !unavailable && view && <AppointmentRows view={view} controller={controller} />}
            </tbody>
          </table>
        </div>
        <Pagination label="Paginación de citas" page={filters.page} total={view?.pagination.total ?? 0}
          empty="0 citas" busy={loading || unavailable} onChange={page => refresh({ page })}
          caption={skeleton ? 'Cargando citas…' : unavailable ? 'Agenda no disponible' : undefined} />
      </div>
    </section>
  </div>
})
