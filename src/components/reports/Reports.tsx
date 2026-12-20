import { Skeleton } from '../ui/Skeleton.tsx'
import { Activity, lazy, Suspense, useState } from 'react'
import { useResource } from '../../hooks/useResource.ts'
import { QueryStatus } from '../ui/QueryStatus.tsx'
import Reminders from './Reminders.tsx'

const OfferHistory = lazy(() => import('./OfferHistory.tsx'))

const tabs = [
  ['reminders', 'Recordatorios prioritarios'],
  ['history', 'Historial de ofertas'],
] as const

export default function Reports() {
  const [active, setActive] = useState(0)
  const [visited, setVisited] = useState(false)
  const query = useResource('metrics')
  const counts = query.data
  const metrics = counts
    ? [
        ['Liberados', counts.released],
        ['Recuperados', counts.assigned],
        ['Cancelaciones tardías', counts.late],
        ['Agotados sin reasignar', counts.exhausted],
        ['Cancelaciones previas', counts.previous],
        ['Inasistencias', counts.missed],
      ]
    : []

  function select(index: number) {
    if (index === 1) setVisited(true)
    setActive(index)
  }

  return (
    <section className="panel" id="report-view">
      <div className="panel-header">
        <div>
          <h2>Recuperación de cupos</h2>
          <p>Resultados de la agenda del 16 al 18 de diciembre de 2026.</p>
        </div>
      </div>
      <QueryStatus query={query} />
      <div
        id="report-metrics"
        aria-busy={query.isPending}
        className="grid grid-cols-2 gap-3 px-5 pb-5 sm:grid-cols-3 xl:grid-cols-6"
      >
        {query.isPending && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-24 w-full" />)}
        {metrics.map(([label, total]) => (
          <div key={label} className="rounded-xl border border-line bg-canvas p-4">
            <div>
              <p className="text-xs font-medium text-muted">{label}</p>
              <strong className="mt-2 block text-2xl tabular-nums">{total}</strong>
            </div>
          </div>
        ))}
      </div>
      <div className="report-tabs" role="tablist" aria-label="Consultas de jefatura">
        {tabs.map(([name, label], index) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={name + '-tab'}
            aria-selected={active === index}
            aria-controls={name + '-panel'}
            tabIndex={active === index ? 0 : -1}
            onClick={() => select(index)}
            onKeyDown={event => {
              const targets: Record<string, number> = { ArrowRight: 1 - index, ArrowLeft: 1 - index, Home: 0, End: 1 }
              const target = targets[event.key]
              if (target === undefined) return
              event.preventDefault()
              select(target)
              document.getElementById(tabs[target][0] + '-tab')?.focus()
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <Activity mode={active === 0 ? 'visible' : 'hidden'}>
        <Reminders />
      </Activity>
      {visited && (
        <Activity mode={active === 1 ? 'visible' : 'hidden'}>
          <Suspense fallback={<p role="status">Cargando ofertas…</p>}>
            <OfferHistory />
          </Suspense>
        </Activity>
      )}
    </section>
  )
}
