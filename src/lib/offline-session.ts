import type { AgendaAction, AgendaMutation, AgendaState, DemoData } from './agenda-types.ts'
import { initialState, processAgenda, processMutation } from './agenda.ts'

// Compartir una sola agenda entre las pestañas que abren el mismo archivo.
export function offlineSession(data: DemoData, key: string, storage: Pick<Storage, 'getItem' | 'setItem'> | null, locks?: LockManager, now = Date.now) {
  let previous = storage?.getItem(key) ?? null
  let current = restore(previous)

  function restore(raw: string | null): AgendaState {
    if (!raw) return initialState(data)
    try {
      const saved = JSON.parse(raw)
      if (Array.isArray(saved?.agenda) && Array.isArray(saved.waiting) && Array.isArray(saved.events)
        && saved.recoveries && typeof saved.recoveries === 'object') return saved
    } catch {
      // Una copia dañada no impide iniciar la demo.
    }
    return initialState(data)
  }

  function run(input?: AgendaAction | Extract<AgendaMutation, { action: 'reply' }>, fresh = false) {
    const expected = previous
    function update(): { state: AgendaState, accepted: boolean, conflict?: boolean } {
      const raw = storage?.getItem(key) ?? null
      if (raw !== previous) {
        current = restore(raw)
        previous = raw
      }
      const conflict = expected !== raw && (fresh || (input && input.action !== 'tick'))
      if (conflict) return { state: current, conflict: true, accepted: false }

      const target = fresh ? initialState(data) : structuredClone(current)
      const instant = now()
      const { accepted, changed } = input?.action === 'reply'
        ? processMutation(target, input, instant) : processAgenda(target, input, instant)
      if (changed || (fresh && accepted)) {
        if (storage) {
          if (fresh && current.events.length) {
            storage.setItem(key + '-archive-' + instant, JSON.stringify(current))
          }
          const next = JSON.stringify(target)
          storage.setItem(key, next)
          previous = next
        }
        current = target
      }
      return { state: current, accepted }
    }
    return storage && locks ? locks.request(key, update) : update()
  }

  return { initial: current, run }
}
