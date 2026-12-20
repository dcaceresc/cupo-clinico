import { useContext } from 'react'
import { DashboardContext } from '../../hooks/useResource.ts'
import { Icon } from '../ui/Icon.tsx'

const sections = [
  [
    'agenda',
    'calendar-month-outline',
    'Agenda',
    'Agenda médica',
    'Gestiona citas y recupera cupos para pacientes en lista de espera.',
  ],
  [
    'waiting',
    'account-group-outline',
    'Lista de espera',
    'Lista de espera',
    'Pacientes ordenados por prioridad clínica y, a igual prioridad, por fecha de ingreso.',
  ],
  [
    'report',
    'chart-line',
    'Panel de jefatura',
    'Panel de jefatura',
    'Revisa la recuperación de cupos, los recordatorios y el historial de ofertas.',
  ],
] as const

export type Section = (typeof sections)[number][0]

export function Navigation({ active, onSelect }: { active: Section; onSelect: (section: Section) => void }) {
  const controller = useContext(DashboardContext)
  return (
    <nav className="app-nav" aria-label="Secciones">
      <div className="page-width">
        {sections.map(([name, icon, label]) => (
          <button
            type="button"
            key={name}
            {...(name === 'waiting' && active !== name && controller?.intent('waiting'))}
            data-view={name}
            hidden={(active === 'report') !== (name === 'report')}
            aria-current={name === active ? 'page' : undefined}
            title={label}
            onClick={() => onSelect(name)}
          >
            <Icon name={icon} />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </nav>
  )
}

export function SectionTitle({ active }: { active: Section }) {
  const [, , label, title, subtitle] = sections.find(([name]) => name === active)!
  return (
    <>
      <p className="mb-4 flex items-center gap-2 text-sm text-muted">
        <span id="area">{active === 'report' ? 'Jefatura' : 'Admisión'}</span>
        <Icon name="chevron-right" className="size-4" />
        <strong id="breadcrumb" className="font-medium text-ink">
          {label}
        </strong>
      </p>
      <section className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 id="title" className="text-3xl font-bold tracking-tight text-christus dark:text-white">
            {title}
          </h1>
          <p id="subtitle" className="mt-1 text-sm text-muted">
            {subtitle}
          </p>
        </div>
        <p className="flex items-center gap-2 text-sm font-medium text-muted">
          <Icon name="map-marker-outline" className="size-4 text-uc dark:text-uc-light" />
          Providencia · CEN-01
        </p>
      </section>
    </>
  )
}
