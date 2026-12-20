import type { AgendaRecord, AgendaRepository } from '../server/repositories/agenda-repository.ts'

export function memoryRepository(): AgendaRepository {
  const records = new Map<string, AgendaRecord>()
  return {
    async read(key) {
      const record = records.get(key)
      return record ? { revision: String(record.version), load: () => structuredClone(record) } : null
    },
    async save(key, revision, record) {
      const current = records.get(key)
      if (revision !== (current ? String(current.version) : null)) return false
      records.set(key, structuredClone(record))
      return true
    },
  }
}
