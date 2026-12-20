import type { AgendaState } from '../../src/lib/agenda-types.ts'
import type { AgendaStore } from '../store.ts'

export interface AgendaRecord {
  state: AgendaState
  version: number
}

export interface AgendaRepository {
  read(key: string): Promise<{ revision: string; load(): AgendaRecord } | null>
  save(key: string, revision: string | null, record: AgendaRecord, previous?: AgendaState): Promise<boolean>
}

// La copia serializada permite comparar la sesión de forma atómica tanto en Redis como en archivos.
// Diferir la lectura del JSON evita deserializar toda la agenda si el índice sigue vigente.
export function storedAgendas(store: AgendaStore): AgendaRepository {
  return {
    async read(key) {
      const raw = await store.read(key)
      if (!raw) return null
      return { revision: raw, load: () => JSON.parse(raw) }
    },
    save(key, revision, record) {
      return store.compareAndSet(key, revision, JSON.stringify(record))
    },
  }
}

// Durante el cambio de motor las sesiones existentes siguen escribiendo en su origen.
// Una caída del motor principal debe propagarse para evitar crear dos copias de la sesión.
export function routeSessions(
  primary: AgendaRepository,
  previous: AgendaRepository,
  destination: 'primary' | 'previous' = 'primary',
): AgendaRepository {
  return {
    async read(key) {
      const active = await primary.read(key)
      if (active) return { ...active, revision: 'primary:' + active.revision }
      const existing = await previous.read(key)
      return existing && { ...existing, revision: 'previous:' + existing.revision }
    },
    save(key, revision, record, before) {
      if (revision === null) {
        const target = destination === 'previous' ? previous : primary
        return target.save(key, null, record)
      }
      if (revision.startsWith('previous:'))
        return previous.save(key, revision.slice('previous:'.length), record, before)
      return primary.save(key, revision.slice('primary:'.length), record, before)
    },
  }
}
