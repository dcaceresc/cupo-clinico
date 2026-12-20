import { memo, useState } from 'react'
import type { AgendaView } from '../../lib/agenda-query.ts'
import { Reminders } from './Reminders.tsx'
import { OfferHistory } from './OfferHistory.tsx'

const tabs = [['reminders', 'Recordatorios prioritarios'], ['history', 'Historial de ofertas']] as const

export const Reports = memo(function Reports({ view, hidden }: { view: AgendaView, hidden: boolean }) {
  const [active, setActive] = useState(0)
  const recoveries = Object.values(view.state.recoveries)
  const metrics = [
    ['Liberados', recoveries.filter((row) => row.status !== 'late').length],
    ['Recuperados', recoveries.filter((row) => row.status === 'assigned').length],
    ['Cancelaciones tardías', recoveries.filter((row) => row.status === 'late').length],
    ['Agotados sin reasignar', recoveries.filter((row) => row.status === 'exhausted').length],
    ['Cancelaciones previas', view.report.previous],
    ['Inasistencias', view.report.missed],
  ]

  return <section className="panel" id="report-view" hidden={hidden}>
    <div className="panel-header"><div><h2>Recuperación de cupos</h2><p>Resultados de la agenda del 16 al 18 de diciembre de 2026.</p></div></div>
    <div id="report-metrics" className="grid grid-cols-2 gap-3 px-5 pb-5 sm:grid-cols-3 xl:grid-cols-6">
      {metrics.map(([label, total]) => <div key={label} className="rounded-xl border border-line bg-canvas p-4">
        <div><p className="text-xs font-medium text-muted">{label}</p><strong className="mt-2 block text-2xl tabular-nums">{total}</strong></div>
      </div>)}
    </div>
    <div className="report-tabs" role="tablist" aria-label="Consultas de jefatura">
      {tabs.map(([name, label], index) => <button key={name} type="button" role="tab" id={name + '-tab'}
        aria-selected={active === index} aria-controls={name + '-panel'} tabIndex={active === index ? 0 : -1}
        onClick={() => setActive(index)} onKeyDown={event => {
          const targets: Record<string, number> = { ArrowRight: 1 - index, ArrowLeft: 1 - index, Home: 0, End: 1 }
          const target = targets[event.key]
          if (target === undefined) return
          event.preventDefault()
          setActive(target)
          document.getElementById(tabs[target][0] + '-tab')?.focus()
        }}>{label}</button>)}
    </div>
    <Reminders view={view} hidden={active !== 0} />
    <OfferHistory view={view} hidden={active !== 1} />
  </section>
})
