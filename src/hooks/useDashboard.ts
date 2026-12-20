import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import { createAgendaClient, offlineKey } from '../lib/dashboard/agenda-client.ts'
import { createDashboard } from '../lib/dashboard/controller.ts'
import { lastMinute, needsClockRefresh } from '../lib/simulation-time.ts'
import { changeKey, restoreWorkspace, workspaceKey } from '../lib/dashboard/workspace.ts'

export function useDashboard(onTick: () => void) {
  const [controller] = useState(createDashboard)
  const snapshot = useSyncExternalStore(controller.subscribe, controller.get, controller.get)
  const [offline, setOffline] = useState(true)
  const [time, setTime] = useState(controller.time)
  const notify = useEffectEvent(onTick)

  useEffect(() => {
    const local = location.protocol === 'file:'
    setOffline(local)
    const client = createAgendaClient(
      local ? JSON.parse(document.getElementById('offline-data')!.textContent) : undefined,
    )
    const stop = controller.start(client, local ? undefined : restoreWorkspace())
    // Al volver a una pestaña suelen llegar juntos focus y visibilitychange.
    let timer: ReturnType<typeof setTimeout> | undefined
    function resume() {
      if (document.hidden) return controller.cancelPrefetch()
      clearTimeout(timer)
      timer = setTimeout(() => {
        const current = controller.get()
        const saved = local ? undefined : restoreWorkspace()
        if (local || saved || current.workspace || current.error) {
          void controller.refresh(saved && saved !== current.workspace ? saved : undefined)
        }
      }, 40)
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) resume()
    }
    function reload(event: StorageEvent) {
      if (event.storageArea !== window.localStorage) return
      if (local) {
        if (event.key === offlineKey || event.key === null) void controller.refreshFromTab()
      } else if (event.key === workspaceKey || event.key === null) {
        void controller.refreshFromTab(restoreWorkspace() ?? null)
      } else if (event.key === changeKey && controller.get().workspace === restoreWorkspace()) {
        void controller.refreshFromTab()
      }
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('focus', resume)
    window.addEventListener('online', resume)
    window.addEventListener('pageshow', restore)
    window.addEventListener('storage', reload)
    return () => {
      clearTimeout(timer)
      stop()
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('focus', resume)
      window.removeEventListener('online', resume)
      window.removeEventListener('pageshow', restore)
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
      const current = controller.time()
      const due = needsClockRefresh(clock, view.nextCloseAt, current)
      if (current !== lastMinute + ':59' || due) timer = setTimeout(tick, 1000 - (elapsed % 1000))
      setTime(current)
      const { busy } = controller.get()
      if (!due || busy || refreshing || performance.now() < retryAfter) return
      refreshing = true
      controller.refresh().then(() => {
        refreshing = false
        if (controller.get().error) retryAfter = performance.now() + 10_000
        else notify()
      })
    }
    tick()
    return () => clearTimeout(timer)
  }, [controller, snapshot.clock])

  return { controller, snapshot, time, offline }
}
