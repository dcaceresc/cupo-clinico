import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import { createAgendaClient, offlineKey } from '../lib/dashboard/agenda-client.ts'
import { createDashboard } from '../lib/dashboard/controller.ts'
import { restoreWorkspace } from '../lib/dashboard/workspace.ts'

export function useDashboard(onTick: () => void) {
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
      if (!document.hidden && (local || controller.get().workspace)) controller.refresh()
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
    const view = snapshot.clock
    const clock = view?.clock
    setTime(controller.time())
    if (!view || !clock) return
    let timer: ReturnType<typeof setTimeout>
    let retryAfter = 0
    let refreshing = false
    const tick = () => {
      const elapsed = Math.max(0, controller.now() - clock.startedAt)
      timer = setTimeout(tick, 1000 - elapsed % 1000)
      const current = controller.time()
      setTime(current)
      const { busy } = controller.get()
      if (busy || refreshing || Date.now() < retryAfter) return
      const at = current.slice(0, 16)
      if ((!view.nextCloseAt || at < view.nextCloseAt) && at.startsWith(clock.day ?? clock.at.slice(0, 10))) return
      refreshing = true
      controller.refresh().then(() => {
        refreshing = false
        if (controller.get().error) retryAfter = Date.now() + 10_000
        else notify()
      })
    }
    tick()
    return () => clearTimeout(timer)
  }, [controller, snapshot.clock])

  return { controller, snapshot, time, offline }
}
