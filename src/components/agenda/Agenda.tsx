import { memo, useEffect, useState } from 'react'
import type { DashboardController } from '../../lib/dashboard/controller.ts'
import type { Group } from '../../lib/agenda-query.ts'
import { normalizePatientCode } from '../../lib/agenda-query.ts'
import { useDebounced, useResource } from '../../hooks/useResource.ts'
import { QueryStatus } from '../ui/QueryStatus.tsx'
import { pageSize } from '../../lib/dashboard/elements.ts'
import { AppointmentRows } from '../appointments/AppointmentRows.tsx'
import { SlotRows } from '../offers/SlotRows.tsx'
import { AgendaSkeleton } from './AgendaSkeleton.tsx'
import { Button, IconButton } from '../ui/Button.tsx'
import { Icon } from '../ui/Icon.tsx'
import { Pagination } from '../ui/Pagination.tsx'
import { PatientSearch } from '../ui/PatientSearch.tsx'

const groups = [
  ['scheduled', 'Agendadas'],
  ['confirmed', 'Confirmadas y llegadas'],
  ['history', 'Historial'],
] as const

const selects = [
  ['specialty', 'Especialidad', 'Todas las especialidades'],
  ['professional', 'Profesional', 'Profesionales'],
  ['box', 'Box', 'Boxes'],
] as const

interface Props {
  days: string[]
  onDetail: (id: string) => void
  controller: DashboardController
  snapshot: ReturnType<DashboardController['get']>
  onOffer: (id: string) => void
}

const emptyFilters = { specialty: '', professional: '', box: '', patient: '' }

export const Agenda = memo(function Agenda({ days, controller, snapshot, onOffer, onDetail }: Props) {
  const { day, busy, clock } = snapshot
  const [filters, setFilters] = useState({ ...emptyFilters, group: 'scheduled' as Group, page: 1, day })
  const [showSlots, setShowSlots] = useState(false)
  const index = days.indexOf(day)
  const count = clock?.pendingCount ?? 0
  const slots = showSlots && count > 0
  if (showSlots && !count) setShowSlots(false)
  if (filters.day !== day) setFilters({ ...filters, day, page: 1 })

  function refresh(changes: Partial<typeof filters>) {
    controller.cancelPrefetch()
    if (changes.day) controller.selectDay(changes.day)
    setFilters({ ...filters, page: 1, ...changes })
  }

  const { patient, day: selected, ...params } = filters
  const search = useDebounced(normalizePatientCode(patient))
  const typing = search !== normalizePatientCode(patient)
  const pageParams = {
    ...params,
    patient: normalizePatientCode(patient),
    desde: selected,
    hasta: selected,
    limit: pageSize,
  }
  function dayIntent(day: string) {
    if (!day || typing) return
    return controller.intent(['appointments', { ...pageParams, desde: day, hasta: day, page: 1 }])
  }
  const query = useResource('appointments', pageParams, !slots && !typing && selected === day)
  function openDetail(id: string) {
    controller.prepareDetail(id, pageParams)
    onDetail(id)
  }
  const view = query.data
  const specialties = useResource('specialties', { limit: 100 })
  const professionals = useResource('professionals', { limit: 100 })
  const boxes = useResource('boxes', { limit: 100 })
  const options = {
    specialty: specialties.data?.items.map(item => item.especialidad),
    professional: professionals.data?.items.map(item => item.profesional_id),
    box: boxes.data?.items.map(item => item.box),
  }
  const loading = typing || query.isPending || query.isPlaceholderData
  const [skeleton, setSkeleton] = useState(false)
  useEffect(() => {
    if (!loading) return setSkeleton(false)
    const timer = setTimeout(() => setSkeleton(true), 300)
    return () => clearTimeout(timer)
  }, [loading])
  const unavailable = query.isError

  return (
    <div className="workspace" id="agenda-view" inert={busy}>
      <section className="panel schedule" aria-labelledby="schedule-title">
        <h2 id="schedule-title" className="sr-only">
          Citas
        </h2>
        {[specialties, professionals, boxes, query].map((result, index) => (
          <QueryStatus key={index} query={result} />
        ))}
        <div id="patient-filter" hidden={slots}>
          <div className="agenda-calendar" role="group" aria-label="Navegar por día">
            <label htmlFor="agenda-day" className="font-bold max-sm:sr-only">
              Día de la agenda
            </label>
            <IconButton
              {...dayIntent(days[index - 1])}
              id="previous-day"
              action="previous"
              label="Día anterior"
              disabled={index <= 0}
              onClick={() => refresh({ day: days[index - 1] })}
            />
            <input
              id="agenda-day"
              className="control"
              type="date"
              required
              min={days[0]}
              max={days.at(-1)}
              value={filters.day}
              onChange={event => {
                if (event.target.validity.valid) refresh({ day: event.target.value })
              }}
            />
            <IconButton
              {...dayIntent(days[index + 1])}
              id="next-day"
              action="next"
              label="Día siguiente"
              disabled={index >= days.length - 1}
              onClick={() => refresh({ day: days[index + 1] })}
            />
            <Button
              id="today"
              action="today"
              title="Volver al día simulado"
              onClick={() => refresh({ day: controller.time().slice(0, 10) })}
            />
          </div>
          <div id="agenda-filters" className="table-filters">
            <PatientSearch id="patient-search" value={filters.patient} onChange={patient => refresh({ patient })} />
            {selects.map(([field, label, placeholder]) => (
              <label key={field} className="select-field">
                {field === 'specialty' && <Icon name="filter-outline" />}
                <select
                  id={field}
                  value={filters[field]}
                  aria-label={label}
                  onChange={event => refresh({ [field]: event.target.value })}
                >
                  <option value="">{placeholder}</option>
                  {[...new Set(options[field])]
                    .sort((a, b) => a.localeCompare(b, 'es'))
                    .map(value => (
                      <option key={value}>{value}</option>
                    ))}
                </select>
              </label>
            ))}
            <Button id="agenda-clear" action="clearFilters" onClick={() => refresh(emptyFilters)} />
          </div>
        </div>
        <div className="border-b border-line px-4 pt-2 sm:px-6">
          <div className="appointment-groups" role="group" aria-label="Estado de las citas">
            {groups.map(([group, label]) => (
              <button
                type="button"
                key={group}
                data-group={group}
                aria-pressed={!slots && filters.group === group}
                onClick={() => {
                  setShowSlots(false)
                  refresh({ group })
                }}
              >
                {label} <span>{view?.pagination.counts[group]}</span>
              </button>
            ))}
            <button
              type="button"
              {...(!slots && count > 0 && controller.intent(['slots', { page: 1, limit: pageSize }]))}
              id="slots-tab"
              aria-pressed={slots}
              aria-controls="available-slots"
              hidden={!count}
              onClick={() => setShowSlots(true)}
            >
              <Icon name="star" className="slot-star" />
              Cupos disponibles <span id="pending-count">{count}</span>
            </button>
          </div>
        </div>
        {slots && <SlotRows onOffer={onOffer} count={count} />}
        <div id="appointments" hidden={slots}>
          <div className="overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th scope="col">Fecha y hora</th>
                  <th scope="col">Paciente</th>
                  <th scope="col">Especialidad</th>
                  <th scope="col">Profesional / Box</th>
                  <th scope="col">Estado</th>
                  <th scope="col">
                    <span className="sr-only">Acción</span>
                  </th>
                </tr>
              </thead>
              <tbody id="rows" inert={loading} aria-busy={loading || undefined}>
                {loading && skeleton
                  ? Array.from({ length: pageSize }, (_, i) => <AgendaSkeleton key={i} />)
                  : view && <AppointmentRows rows={view.items} onDetail={openDetail} intent={controller.intent} />}
              </tbody>
            </table>
          </div>
          <Pagination
            label="Paginación de citas"
            page={view?.pagination.page ?? 1}
            total={view?.pagination.total ?? 0}
            empty="0 citas"
            busy={loading || unavailable}
            onIntent={page => controller.intent(['appointments', { ...pageParams, page }])}
            onChange={page => refresh({ page })}
            caption={loading ? 'Cargando citas…' : unavailable ? 'Agenda no disponible' : undefined}
          />
        </div>
      </section>
    </div>
  )
})
