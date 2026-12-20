import type { DashboardStore } from './controller.ts'
import type { createSynchronization } from './synchronization.ts'
import type { createCacheUpdates } from './cache-updates.ts'
import { ApiError } from './agenda-client.ts'
import type { Outcome } from './agenda-client.ts'
import { resourceOptions } from './query-keys.ts'
import type { Command } from './query-keys.ts'
import { publishChange, saveWorkspace } from './workspace.ts'

export function createMutation(
  store: DashboardStore,
  sync: ReturnType<typeof createSynchronization>,
  updates: ReturnType<typeof createCacheUpdates>,
) {
  const { cache, update } = store
  const { synchronize, refresh } = sync
  const { copyTemplate, applyResult } = updates
  return async function perform(change: Command, fresh = false) {
    if (store.snapshot.busy || !store.snapshot.clock) return
    ++store.sequence
    update({ busy: true, error: '' })
    let saved: Outcome | undefined
    try {
      await cache.cancelQueries({ queryKey: [store.snapshot.workspace, 'clock'] })
      const row =
        change.action !== 'clock'
          ? cache.getQueryData(
              resourceOptions(store.client, store.snapshot.workspace, 'appointment', { id: change.id }).queryKey,
            )?.data
          : undefined
      const result = await store.client.write(
        store.snapshot.workspace,
        { ...change, version: store.snapshot.version },
        fresh,
      )
      if (fresh || result.workspace !== store.snapshot.workspace) {
        if (!store.client.offline) saveWorkspace(result.workspace ?? undefined)
        await cache.cancelQueries()
        if (!store.snapshot.workspace && result.workspace && result.clockView && !fresh) {
          copyTemplate(result.workspace)
          cache.removeQueries({ queryKey: [null] })
        } else cache.clear()
      } else if (result.workspace && !store.client.offline) {
        publishChange(result.workspace, result.version)
      }
      if (!row || store.pending || !(await applyResult(change, result, row))) {
        await synchronize(false, change, fresh, result)
      }
      saved = result
    } catch (error) {
      await synchronize()
      update({ error: error instanceof ApiError ? error.message : 'No se pudo guardar el cambio. Revisa la conexión.' })
    } finally {
      update({ busy: false })
      if (store.pending) {
        const next = store.pending
        store.pending = undefined
        await refresh(next.workspace)
      }
    }
    // No abrir diálogos con el resultado de la sesión que se acaba de abandonar.
    if (saved?.workspace === store.snapshot.workspace && (saved.generation ?? 0) === store.generation) return saved
  }
}
