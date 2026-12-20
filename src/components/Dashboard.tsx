import { IconButton } from './ui/Button.tsx'
import { DetailSkeleton, Skeleton } from './ui/Skeleton.tsx'
import { Dialog } from './ui/Dialog.tsx'
import { QueryClientProvider } from '@tanstack/react-query'
import { DashboardContext } from '../hooks/useResource.ts'
import { Activity, lazy, Suspense, useEffect, useState } from 'react'
import type { Outcome } from '../lib/dashboard/agenda-client.ts'
import { reference } from '../lib/simulation-time.ts'
import { useDashboard } from '../hooks/useDashboard.ts'
import { AppHeader } from './layout/AppHeader.tsx'
import { AppFooter } from './layout/AppFooter.tsx'
import type { Section } from './layout/Navigation.tsx'
import { Navigation, SectionTitle } from './layout/Navigation.tsx'
import { Agenda } from './agenda/Agenda.tsx'
import { confirmReset } from './simulation/confirm-reset.ts'

const AppointmentDetail = lazy(() => import('./appointments/AppointmentDetail.tsx'))
const OfferDialog = lazy(() => import('./offers/OfferDialog.tsx'))
const WaitingList = lazy(() => import('./waiting-list/WaitingList.tsx'))
const Reports = lazy(() => import('./reports/Reports.tsx'))
const ClockDialog = lazy(() => import('./simulation/ClockDialog.tsx'))

export default function Dashboard({ days }: { days: string[] }) {
  const [active, setActive] = useState<Section>('agenda')
  const [visited, setVisited] = useState<Section[]>(['agenda'])
  const [detail, setDetail] = useState<string>()
  const [clockOpen, setClockOpen] = useState(false)
  const [offer, setOffer] = useState<string>()
  const [announcement, announce] = useState('')
  const [notice, setNotice] = useState<{ message: string; success?: boolean }>()
  const { controller, snapshot, time, offline } = useDashboard(() => {
    announce('Agenda actualizada según la hora simulada.')
  })
  const { clock, busy, error, revision } = snapshot
  const manager = active === 'report'

  useEffect(() => {
    if (!revision) return
    setDetail(undefined)
    setOffer(undefined)
    setClockOpen(false)
    setNotice(undefined)
    setActive(section => (section === 'report' ? section : 'agenda'))
  }, [revision])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  function dismissOffer(reason?: 'expired' | 'updated') {
    setOffer(undefined)
    if (reason)
      setNotice({
        message:
          reason === 'expired'
            ? 'La oferta venció al comenzar la cita.'
            : 'La oferta ya fue gestionada en otra pestaña.',
      })
    requestAnimationFrame(() =>
      document.getElementById(controller.get().clock?.pendingCount ? 'slots-tab' : 'patient-search')?.focus(),
    )
  }

  function navigate(section: Section) {
    setNotice(undefined)
    if (!visited.includes(section)) setVisited(previous => [...previous, section])
    setActive(section)
  }

  async function applyClock(at: string, fresh: boolean, reset = false) {
    if (!(await controller.perform({ action: 'clock', at }, fresh))) return
    setClockOpen(false)
    announce(reset ? 'Demo reiniciada.' : 'Reloj actualizado.')
  }

  function cancel(id: string, recovery: Outcome['recovery']) {
    announce('Cita actualizada.')
    if (recovery === 'open') {
      setNotice(undefined)
      setOffer(id)
    } else
      setNotice({
        message:
          recovery === 'late'
            ? 'Cancelación tardía. Quedaba menos de una hora y el cupo no se liberó.'
            : 'Cupo sin reasignar. No quedan pacientes elegibles.',
      })
  }

  function reply(patient: string, result: Outcome) {
    if (result.recovery === 'open') return
    if (result.recovery === 'assigned') {
      setNotice({ message: 'Cupo recuperado. Cita confirmada para ' + patient + '.', success: true })
    } else setNotice({ message: 'Cupo sin reasignar. No quedan pacientes elegibles.' })
    dismissOffer()
  }

  const loading = (
    <div className="panel space-y-4 p-5" role="status">
      <span className="sr-only">Cargando…</span>
      <Skeleton className="h-6 w-52" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  )
  return (
    <QueryClientProvider client={controller.cache}>
      <DashboardContext.Provider value={controller}>
        <AppHeader
          time={time}
          manager={manager}
          busy={busy}
          ready={Boolean(clock)}
          onProfile={isManager => navigate(isManager ? 'report' : 'agenda')}
          onClock={() => setClockOpen(true)}
          onReset={async () => {
            if (await confirmReset()) await applyClock(reference, true, true)
          }}
        />
        <Navigation active={active} onSelect={navigate} />
        <main id="main" className="min-w-0 flex-1">
          <div className="page-width py-5 lg:pb-8" key={revision}>
            <SectionTitle active={active} />
            <p id="api-feedback" className="api-feedback" role="status" hidden={!error}>
              {error}
              {error && (
                <button className="ml-3 underline" onClick={() => controller.refresh()}>
                  Reintentar
                </button>
              )}
            </p>
            <p
              id="slot-outcome"
              role="status"
              className={'callout mb-4 ' + (notice?.success ? 'success' : 'late')}
              hidden={!notice}
            >
              {notice?.message}
            </p>
            <Activity mode={active === 'agenda' ? 'visible' : 'hidden'}>
              <Agenda days={days} controller={controller} snapshot={snapshot} onOffer={setOffer} onDetail={setDetail} />
            </Activity>
            {visited.includes('waiting') && (
              <Activity mode={active === 'waiting' ? 'visible' : 'hidden'}>
                <Suspense fallback={loading}>
                  <WaitingList />
                </Suspense>
              </Activity>
            )}
            {visited.includes('report') && (
              <Activity mode={manager ? 'visible' : 'hidden'}>
                <Suspense fallback={loading}>
                  <Reports />
                </Suspense>
              </Activity>
            )}
          </div>
        </main>
        <AppFooter offline={offline} />
        <Suspense
          fallback={
            detail || offer ? (
              <Dialog
                id="loading-dialog"
                title="loading-title"
                busy={false}
                onDismiss={() => (offer ? dismissOffer() : setDetail(undefined))}
              >
                <div className="detail-header">
                  <h2 id="loading-title">{offer ? 'Gestión de cupos' : 'Detalle de cita'}</h2>
                  <IconButton
                    action="close"
                    label="Cerrar"
                    onClick={() => (offer ? dismissOffer() : setDetail(undefined))}
                  />
                </div>
                <div className="px-5">
                  <DetailSkeleton
                    offer={Boolean(offer)}
                    message={offer ? 'Cargando oferta del cupo…' : 'Cargando detalle de cita…'}
                  />
                </div>
              </Dialog>
            ) : (
              loading
            )
          }
        >
          {clockOpen && clock && (
            <ClockDialog
              days={days}
              view={clock}
              hasSession={snapshot.version > 0}
              time={time}
              busy={busy}
              error={error}
              onDismiss={() => setClockOpen(false)}
              onApply={applyClock}
            />
          )}
          {detail && !manager && (
            <AppointmentDetail
              id={detail}
              time={time}
              busy={busy}
              controller={controller}
              onCancel={cancel}
              onDismiss={() => setDetail(undefined)}
            />
          )}
          {offer && !manager && (
            <OfferDialog
              id={offer}
              time={time}
              controller={controller}
              busy={busy}
              onReply={reply}
              onDismiss={reason => {
                if (!reason) announce('Oferta pendiente en Cupos disponibles.')
                dismissOffer(reason)
              }}
            />
          )}
        </Suspense>
        <div id="announcement" role="status" className="sr-only">
          {announcement}
        </div>
      </DashboardContext.Provider>
    </QueryClientProvider>
  )
}
