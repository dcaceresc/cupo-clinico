import type { DashboardStore } from './controller.ts'
import { ApiError } from './agenda-client.ts'
import type { Name, Outcome } from './agenda-client.ts'
import { needsClockRefresh, reference } from '../simulation-time.ts'
import { restoreWorkspace, saveWorkspace } from './workspace.ts'
import type { Command } from './query-keys.ts'
import { affected, affectedQueries, dynamic, resourceOptions } from './query-keys.ts'

export function createSynchronization(store: DashboardStore) {
  const { cache, update } = store
  async function invalidate(names: Name[], id?: string) {
    const filters = affectedQueries(store.snapshot.workspace, names, id)
    // También puede estar en vuelo la primera lectura de una página, todavía sin datos en caché.
    await cache.cancelQueries(filters)
    await cache.invalidateQueries(filters)
  }

  function switchSession(workspace: string | null) {
    ++store.sequence
    cache.clear()
    store.generation = 0
    update({
      workspace,
      clock: undefined,
      version: 0,
      day: reference.slice(0, 10),
      revision: store.snapshot.revision + 1,
      error: '',
    })
  }

  async function synchronize(initial = false, change?: Command, fresh = false, result?: Outcome) {
    const token = ++store.sequence
    const key = result?.workspace ?? store.snapshot.workspace
    const switched = key !== store.snapshot.workspace
    const previousDay = store.snapshot.clock?.simulatedAt.slice(0, 10) ?? reference.slice(0, 10)
    const load = <K extends 'clock' | 'session'>(name: K) => cache.query(resourceOptions(store.client, key, name))
    try {
      // No descontar del reloj el tiempo que tarda una lectura de sesión más lenta.
      const readClock = async () => ({ response: await load('clock'), received: performance.now() })
      const [reading, session] = await Promise.all([readClock(), initial ? load('session') : undefined])
      if (token !== store.sequence) return
      const { response: clock, received } =
        session && session.data.version > reading.response.meta!.version ? await readClock() : reading
      if (token !== store.sequence) return
      const { serverNow, version, generation: currentGeneration = 0 } = clock.meta!
      store.origin = serverNow - received
      const reset = fresh || (!initial && currentGeneration !== store.generation)
      store.generation = currentGeneration
      if (reset && !fresh) cache.clear()
      const follow = reset || store.snapshot.day === previousDay || change?.action === 'clock'
      const day = follow ? clock.data.simulatedAt.slice(0, 10) : store.snapshot.day
      const external = version !== (result?.version ?? store.snapshot.version)
      const previous = store.snapshot.clock
      const expired = previous && needsClockRefresh(previous.clock, previous.nextCloseAt, clock.data.simulatedAt)
      update({
        workspace: key,
        clock: clock.data,
        version,
        day,
        error: '',
        revision: store.snapshot.revision + Number(reset),
      })
      if (!initial && !reset && !switched) {
        if (external || expired) await invalidate(dynamic)
        else if (change) await invalidate(affected(change), change.action === 'transition' ? change.id : undefined)
      }
    } catch (error) {
      if (token !== store.sequence) return
      if (key && error instanceof ApiError && ['invalidSession', 'missingSession'].includes(error.code)) {
        if (restoreWorkspace() === key) saveWorkspace()
        switchSession(null)
        await synchronize(true)
      } else {
        // Una escritura aceptada sigue siendo válida aunque falle la lectura posterior.
        if (result) {
          update({
            workspace: key,
            version: result.version,
            revision: store.snapshot.revision + Number(fresh),
            day: change?.action === 'clock' ? change.at.slice(0, 10) : store.snapshot.day,
          })
          await invalidate(dynamic)
        }
        update({ error: error instanceof ApiError ? error.message : 'No se pudo sincronizar la agenda.' })
      }
    }
  }

  async function refresh(workspace?: string | null) {
    if (store.snapshot.busy) {
      if (!store.pending || workspace !== undefined) store.pending = { workspace }
      return
    }
    if (workspace !== undefined && workspace !== store.snapshot.workspace) switchSession(workspace)
    await synchronize(!store.snapshot.clock)
  }

  function refreshFromTab(workspace?: string | null) {
    // Un aviso de escritura puede llegar durante una lectura de la versión anterior.
    if (!store.snapshot.busy) void cache.cancelQueries({ queryKey: [store.snapshot.workspace, 'clock'] })
    return refresh(workspace)
  }

  return { refresh, refreshFromTab, synchronize }
}
