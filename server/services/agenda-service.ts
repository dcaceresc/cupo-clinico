import type { AgendaRequest, DemoData } from '../../src/lib/agenda-types.ts'
import type { AgendaResponse, Query } from '../../src/lib/agenda-query.ts'
import type { AgendaRepository } from '../repositories/agenda-repository.ts'
import { initialState, processAgenda } from '../../src/lib/agenda.ts'
import { agendaReader } from '../../src/lib/agenda-query.ts'

interface Dependencies {
  repository: AgendaRepository | null
  data: DemoData
  now: () => number
  newId: () => string
}

interface Operation {
  workspace: string | null
  query: Query
  appointment?: string
  input?: AgendaRequest
}

type Result = AgendaResponse | 'missingSession' | 'conflict' | 'rejected' | 'unconfigured'

export function createAgendaService({ repository, data, now, newId }: Dependencies) {
  const snapshot = agendaReader(data)
  const initial = snapshot(initialState(data))
  let cached: { workspace: string, revision: string, version: number, read: ReturnType<typeof snapshot> } | undefined

  async function execute({ workspace, query, appointment, input }: Operation): Promise<Result> {
    if (!input && !workspace) return { ...initial(query, appointment), version: 0, serverNow: now() }
    if (!repository) return 'unconfigured'

    const detailId = input?.id ?? appointment
    // Si otra petición guarda los vencimientos primero, releer sin repetir acciones del usuario.
    for (let attempt = 0; attempt < 3; attempt++) {
      const saved = workspace ? await repository.read(workspace) : null
      if (workspace && !saved) return 'missingSession'
      const instant = now()
      if (!input && workspace && cached?.workspace === workspace && cached.revision === saved?.revision) {
        return { workspace, version: cached.version, ...cached.read(query, detailId), serverNow: instant }
      }

      const prior = saved?.load()
      const record = prior
        ? input || prior.state.clock ? structuredClone(prior) : prior
        : { state: initialState(data), version: 0 }
      if (input && input.version !== record.version) return 'conflict'
      const { changed, accepted } = processAgenda(record.state, input, instant)
      const key = workspace ?? newId()
      // Los vencimientos se conservan aunque la operación solicitada ya no sea válida.
      if (changed) {
        record.version++
        if (!await repository.save(key, saved?.revision ?? null, record, prior?.state)) {
          if (input) return 'conflict'
          continue
        }
      }
      if (!accepted) return 'rejected'
      const read = snapshot(record.state)
      if (!input && saved && !record.state.clock) {
        cached = { workspace: key, revision: saved.revision, version: record.version, read }
      }
      return { workspace: key, version: record.version, ...read(query, detailId), serverNow: now() }
    }
    return 'conflict'
  }

  return { execute, configured: repository !== null }
}

export type AgendaService = ReturnType<typeof createAgendaService>
