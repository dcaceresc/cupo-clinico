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

type Failure = 'missingSession' | 'conflict' | 'rejected' | 'unconfigured'

export function createAgendaService({ repository, data, now, newId }: Dependencies) {
  const snapshot = agendaReader(data)
  const initial = snapshot(initialState(data))
  let cached: { workspace: string, revision: string, version: number, read: ReturnType<typeof snapshot> } | undefined

  type Resolution = {
    workspace?: string
    version: number
    serverNow: number
    read: () => ReturnType<typeof snapshot>
  }

  async function resolve(workspace: string | null, input?: AgendaRequest): Promise<Resolution | Failure> {
    if (!input && !workspace) return { read: () => initial, version: 0, serverNow: now() }
    if (!repository) return 'unconfigured'

    // Si otra petición guarda los vencimientos primero, releer sin repetir acciones del usuario.
    for (let attempt = 0; attempt < 3; attempt++) {
      const saved = workspace ? await repository.read(workspace) : null
      if (workspace && !saved) return 'missingSession'
      const instant = now()
      if (!input && workspace && cached?.workspace === workspace && cached.revision === saved?.revision) {
        const { version, read } = cached
        return { workspace, version, read: () => read, serverNow: instant }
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
      // La consulta de sesión comparte los cierres sin construir los índices de la agenda.
      const read = () => {
        const view = snapshot(record.state)
        if (!input && saved && !record.state.clock && !changed) {
          cached = { workspace: key, revision: saved.revision, version: record.version, read: view }
        }
        return view
      }
      return { workspace: key, version: record.version, read, serverNow: now() }
    }
    return 'conflict'
  }

  async function execute({ workspace, query, appointment, input }: Operation): Promise<AgendaResponse | Failure> {
    const result = await resolve(workspace, input)
    if (typeof result === 'string') return result
    const { read, ...metadata } = result
    return { ...read()(query, input?.id ?? appointment), ...metadata }
  }

  async function session(workspace: string | null) {
    const result = await resolve(workspace)
    if (typeof result === 'string') return result
    return { workspace, version: result.version, serverNow: result.serverNow }
  }

  return { execute, session, configured: repository !== null }
}

export type AgendaService = ReturnType<typeof createAgendaService>
