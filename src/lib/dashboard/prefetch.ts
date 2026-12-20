import type { DashboardStore } from './controller.ts'
import type { Name, Params } from './agenda-client.ts'
import { resourceOptions } from './query-keys.ts'
import { pageSize } from './elements.ts'

type Read = [Exclude<Name, 'session' | 'clock'>, Params]
type Target = Read | 'waiting' | (() => Promise<unknown>)
type IntentEvent = { currentTarget: HTMLElement }

export function createPrefetch(store: DashboardStore) {
  const { cache } = store
  let timer: ReturnType<typeof setTimeout> | undefined
  let owner: HTMLElement | undefined
  let running = 0
  let waiting: { revision: number; params: Params } | undefined
  const abort = new Set<() => void>()

  function cancel() {
    clearTimeout(timer)
    owner = undefined
    for (const stop of abort) stop()
    abort.clear()
  }

  function allowed() {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    return (
      store.snapshot.clock &&
      !store.snapshot.busy &&
      !store.client.offline &&
      !document.hidden &&
      navigator.onLine !== false &&
      !connection?.saveData
    )
  }

  async function run(target: Read | (() => Promise<unknown>)) {
    if (running >= 2) return
    running++
    let stop: (() => void) | undefined
    try {
      if (typeof target === 'function') {
        await target()
        return
      }
      const options = resourceOptions(store.client, store.snapshot.workspace, ...target)
      const filters = { queryKey: options.queryKey, exact: true }
      if (cache.isFetching(filters)) return
      // Solo se puede cancelar una lectura propia que ninguna vista haya adoptado.
      stop = () => {
        void cache.cancelQueries({ ...filters, type: 'inactive' })
      }
      abort.add(stop)
      await cache.query(options)
    } catch {
      // La vista normal puede volver a solicitar el recurso si falla la precarga.
    } finally {
      if (stop) abort.delete(stop)
      running--
    }
  }

  function intent(target: Target) {
    function start({ currentTarget }: IntentEvent) {
      if (owner === currentTarget || currentTarget.matches(':disabled') || !allowed()) return
      cancel()
      owner = currentTarget
      timer = setTimeout(() => {
        if (!currentTarget.isConnected || currentTarget.matches(':disabled') || !allowed()) return cancel()
        if (target === 'waiting') {
          const params =
            waiting?.revision === store.snapshot.revision
              ? waiting.params
              : { center: '', patient: '', page: 1, limit: pageSize }
          void run(['waiting', params])
          void run(['centers', { limit: 100 }])
        } else void run(target)
      }, 150)
    }
    function leave({ currentTarget }: IntentEvent) {
      if (owner === currentTarget) cancel()
    }
    return {
      onFocus: start,
      onPointerEnter: start,
      onPointerLeave: leave,
      onBlur: leave,
      onClickCapture({ currentTarget }: IntentEvent) {
        // Tras el clic, la consulta en curso pertenece a la vista que va a abrirse.
        if (owner === currentTarget) abort.clear()
        cancel()
      },
    }
  }

  return {
    cancel,
    intent,
    rememberWaiting(params: Params) {
      waiting = { revision: store.snapshot.revision, params }
    },
  }
}
