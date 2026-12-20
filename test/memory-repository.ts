import type { AgendaMutation, DemoData } from '../src/lib/agenda-types.ts'
import { initialState, processAgenda, processMutation } from '../src/lib/agenda.ts'
import { agendaOperations } from '../server/services/agenda-service.ts'
import type { Failure } from '../server/services/agenda-service.ts'
import type { AgendaRecord, AgendaRepository } from './agenda-repository.ts'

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

interface Dependencies {
  repository: AgendaRepository
  data: DemoData
  now: () => number
}

export function createAgendaService({ repository, data, now }: Dependencies) {
  async function resolve(workspace: string, input?: AgendaMutation, create = false) {
    // Reintentar únicamente los cierres automáticos, nunca las acciones del usuario.
    for (let attempt = 0; attempt < 3; attempt++) {
      const saved = await repository.read(workspace)
      if (create && saved) return 'conflict' as const
      if (!create && !saved) return 'missingSession' as const
      const prior = saved?.load()
      const record = prior ? structuredClone(prior) : { state: initialState(data), version: 0 }
      if (input && input.version !== record.version) return 'conflict' as const
      const instant = now()
      const outcome: { accepted: boolean; changed: boolean; error?: Failure } = input
        ? processMutation(record.state, input, instant)
        : processAgenda(record.state, undefined, instant)
      if (outcome.changed) {
        record.version++
        if (!(await repository.save(workspace, saved?.revision ?? null, record, prior?.state))) {
          if (input) return 'conflict' as const
          continue
        }
      }
      if (!outcome.accepted) return outcome.error ?? ('rejected' as const)
      return { ...record, serverNow: now() }
    }
    return 'conflict' as const
  }

  return agendaOperations(resolve)
}
