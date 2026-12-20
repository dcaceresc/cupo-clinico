import { useEffect, useState } from 'react'
import type { AgendaView } from '../lib/agenda-query.ts'
import type { Recovery } from '../lib/agenda-types.ts'
import { reference } from '../lib/simulation-time.ts'
import { useDashboard } from '../hooks/useDashboard.ts'
import { AppHeader } from './layout/AppHeader.tsx'
import { AppFooter } from './layout/AppFooter.tsx'
import type { Section } from './layout/Navigation.tsx'
import { Navigation, SectionTitle } from './layout/Navigation.tsx'
import { Agenda } from './agenda/Agenda.tsx'
import { AppointmentDetail } from './appointments/AppointmentDetail.tsx'
import { OfferDialog } from './offers/OfferDialog.tsx'
import { WaitingList } from './waiting-list/WaitingList.tsx'
import { Reports } from './reports/Reports.tsx'
import { ClockDialog } from './simulation/ClockDialog.tsx'
import { confirmReset } from './simulation/confirm-reset.ts'

export default function Dashboard({ days }: { days: string[] }) {
  const [active, setActive] = useState<Section>('agenda')
  const [session, setSession] = useState(0)
  const [clockOpen, setClockOpen] = useState(false)
  const [offer, setOffer] = useState<string>()
  const [announcement, announce] = useState('')
  const [notice, setNotice] = useState<{ message: string, success?: boolean }>()
  const { controller, snapshot, time, offline } = useDashboard(expired => {
    announce('Agenda actualizada según la hora simulada.')
    if (offer && expired.includes(offer)) setNotice({ message: 'La oferta venció al comenzar la cita.' })
  })
  const { view, busy, detail, error } = snapshot
  const manager = active === 'report'

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!offer || view?.slots.some(row => row.cita_id === offer)) return
    setOffer(undefined)
    document.getElementById(view?.slots.length ? 'slots-tab' : 'patient-search')?.focus({ preventScroll: true })
  }, [offer, view])

  function navigate(section: Section) {
    setNotice(undefined)
    setActive(section)
  }

  async function applyClock(at: string, fresh: boolean, reset = false) {
    if (!await controller.perform({ action: 'clock', at }, fresh)) return
    setClockOpen(false)
    if (fresh) {
      setSession(previous => previous + 1)
      navigate(manager ? 'report' : 'agenda')
    }
    announce(reset ? 'Demo reiniciada.' : 'Reloj actualizado.')
  }

  function cancel(id: string, recovery: Recovery) {
    announce('Cita actualizada.')
    if (recovery.status === 'open') {
      setNotice(undefined)
      setOffer(id)
    } else setNotice({ message: recovery.status === 'late'
      ? 'Cancelación tardía. Quedaba menos de una hora y el cupo no se liberó.'
      : 'Cupo sin reasignar. No quedan pacientes elegibles.' })
  }

  function reply(id: string, result: AgendaView) {
    const latest = result.state.events[0]
    announce(latest.label + '. ' + latest.detail)
    const recovery = result.state.recoveries[id]
    if (recovery.status === 'assigned') {
      setNotice({ message: 'Cupo recuperado. Cita confirmada para ' + recovery.offers.at(-1)!.paciente_id + '.', success: true })
    } else if (recovery.status === 'exhausted') setNotice({ message: 'Cupo sin reasignar. ' + latest.detail })
  }

  return <>
    <AppHeader time={time} manager={manager} busy={busy} ready={Boolean(view)}
      onProfile={isManager => navigate(isManager ? 'report' : 'agenda')}
      onClock={() => setClockOpen(true)}
      onReset={async () => {
        if (await confirmReset()) await applyClock(reference, true, true)
      }} />
    <Navigation active={active} onSelect={navigate} />
    <main id="main" className="min-w-0 flex-1">
      <div className="page-width py-5 lg:pb-8" key={session}>
        <SectionTitle active={active} />
        <p id="api-feedback" className="api-feedback" role="status" hidden={!error}>{error}</p>
        <p id="slot-outcome" role="status" className={'callout mb-4 ' + (notice?.success ? 'success' : 'late')}
          hidden={!notice}>{notice?.message}</p>
        <Agenda days={days} hidden={active !== 'agenda'} controller={controller} snapshot={snapshot} onOffer={setOffer} />
        {view && <WaitingList view={view} hidden={active !== 'waiting'} />}
        {view && <Reports view={view} hidden={!manager} />}
      </div>
    </main>
    <AppFooter offline={offline} />
    {clockOpen && view && <ClockDialog days={days} view={view} time={time} busy={busy} error={error}
      onDismiss={() => setClockOpen(false)} onApply={applyClock} />}
    {detail && view && !manager && <AppointmentDetail row={detail} state={view.state} time={time}
      busy={busy} controller={controller} onCancel={cancel} />}
    {offer && view && !manager && <OfferDialog id={offer} view={view} time={time} controller={controller}
      busy={busy} onReply={result => reply(offer, result)} onDismiss={() => {
        setOffer(undefined)
        announce('Oferta pendiente en Cupos disponibles.')
        requestAnimationFrame(() => document.getElementById('slots-tab')?.focus())
      }} />}
    <div id="announcement" role="status" className="sr-only">{announcement}</div>
  </>
}
