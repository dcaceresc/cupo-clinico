import { initialState, processAgenda } from './agenda.mjs'

// Compartir una sola agenda entre las pestañas que abren el mismo archivo.
export function offlineSession(data, key, storage, locks) {
  let previous = storage?.getItem(key) ?? null
  let current = restore(previous)

  function restore(raw) {
    try {
      const saved = JSON.parse(raw)
      if (Array.isArray(saved?.agenda) && Array.isArray(saved.waiting) && Array.isArray(saved.events)
        && saved.recoveries && typeof saved.recoveries === 'object') return saved
    } catch {
      // Una copia dañada no impide iniciar la demo.
    }
    return initialState(data)
  }

  function run(input, fresh = false) {
    const expected = previous
    function update() {
      const raw = storage?.getItem(key) ?? null
      if (raw !== previous) {
        current = restore(raw)
        previous = raw
      }
      const conflict = expected !== raw && (fresh || (input && input.action !== 'tick'))
      if (conflict) return { state: current, conflict: true, accepted: false }

      const target = fresh ? initialState(data) : structuredClone(current)
      const { accepted, changed } = processAgenda(target, input)
      if (changed || (fresh && accepted)) {
        if (storage) {
          if (fresh && current.events.length) {
            storage.setItem(key + '-archive-' + Date.now(), JSON.stringify(current))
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
