import type { AgendaState } from '../../src/lib/agenda-types.ts'
import type { AgendaStore } from '../store.ts'

export interface AgendaRecord {
  state: AgendaState
  version: number
}

export interface AgendaRepository {
  read(key: string): Promise<{ revision: string, load(): AgendaRecord } | null>
  save(key: string, revision: string | null, record: AgendaRecord): Promise<boolean>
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
