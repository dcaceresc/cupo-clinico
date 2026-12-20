import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import { createAgendaClient, offlineKey } from '../lib/dashboard/agenda-client.ts'
import { createDashboard } from '../lib/dashboard/controller.ts'
import { restoreWorkspace } from '../lib/dashboard/workspace.ts'

export function useDashboard(onTick: (expired: string[]) => void) {
  const [controller] = useState(createDashboard)
  const snapshot = useSyncExternalStore(controller.subscribe, controller.get, controller.get)
  const [offline, setOffline] = useState(true)
  const [time, setTime] = useState(controller.time)
  const notify = useEffectEvent(onTick)

  useEffect(() => {
    const local = location.protocol === 'file:'
    setOffline(local)
    const client = createAgendaClient(local ? JSON.parse(document.getElementById('offline-data')!.textContent) : undefined)
    const stop = controller.start(client, local ? undefined : restoreWorkspace())
    const resume = () => {
      if (!document.hidden && (local || controller.hasWorkspace())) controller.refresh()
    }
    const reload = (event: StorageEvent) => {
      if (event.key === offlineKey) controller.refresh()
    }
    document.addEventListener('visibilitychange', resume)
    if (local) window.addEventListener('storage', reload)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('storage', reload)
    }
  }, [controller])

  useEffect(() => {
    const view = snapshot.view
    const clock = view?.state.clock
    setTime(controller.time())
    if (!view || !clock) return
    let timer: ReturnType<typeof setTimeout>
    let retryAfter = 0
    const tick = () => {
      const elapsed = Math.max(0, controller.now() - clock.startedAt)
      timer = setTimeout(tick, 1000 - elapsed % 1000)
      const current = controller.time()
      setTime(current)
      const { busy, detail } = controller.get()
      if (busy || Date.now() < retryAfter) return
      const at = current.slice(0, 16)
      const expired = view.slots.filter(row => row.fecha_hora <= at).map(row => row.cita_id)
      if (!expired.length && (!view.nextCloseAt || at < view.nextCloseAt)
        && at.startsWith(clock.day ?? clock.at.slice(0, 10))) return
      controller.perform({ action: 'tick', id: detail?.cita_id }).then(result => {
        if (result) notify(expired)
        else retryAfter = Date.now() + 10_000
      })
    }
    tick()
    return () => clearTimeout(timer)
  }, [controller, snapshot.view])

  return { controller, snapshot, time, offline }
}
