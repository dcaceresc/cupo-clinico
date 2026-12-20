import type { AgendaMutation, AgendaRequest, AgendaState, DemoData } from '../../src/lib/agenda-types.ts'
import type { AgendaResponse, Query } from '../../src/lib/agenda-query.ts'
import type { AgendaRepository } from '../repositories/agenda-repository.ts'
import { initialState, processAgenda, processMutation } from '../../src/lib/agenda.ts'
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

type Write = { legacy: AgendaRequest } | { mutation: AgendaMutation; create?: string }
type Failure =
  'missingAppointment' | 'missingOffer' | 'missingSlot' | 'missingSession' | 'conflict' | 'rejected' | 'unconfigured'

export function createAgendaService({ repository, data, now, newId }: Dependencies) {
  const snapshot = agendaReader(data)
  const template = initialState(data)
  const initial = snapshot(template)
  let cached:
    | { workspace: string; revision: string; version: number; state: AgendaState; read: ReturnType<typeof snapshot> }
    | undefined

  type Resolution = {
    workspace?: string
    version: number
    serverNow: number
    state: AgendaState
    read: () => ReturnType<typeof snapshot>
  }

  async function resolve(workspace: string | null, write?: Write): Promise<Resolution | Failure> {
    const input = write && ('legacy' in write ? write.legacy : write.mutation)
    const create = write && 'mutation' in write ? write.create : undefined
    if (!input && !workspace) return { state: template, read: () => initial, version: 0, serverNow: now() }
    if (!repository) return 'unconfigured'
    // La inserción condicional protege la carrera. La lectura también cubre el almacén anterior.
    if (create && (await repository.read(create))) return 'conflict'

    // Si otra petición guarda los vencimientos primero, releer sin repetir acciones del usuario.
    for (let attempt = 0; attempt < 3; attempt++) {
      const saved = workspace ? await repository.read(workspace) : null
      if (workspace && !saved) return 'missingSession'
      const instant = now()
      if (!input && workspace && cached?.workspace === workspace && cached.revision === saved?.revision) {
        const { version, read, state } = cached
        return { workspace, version, state, read: () => read, serverNow: instant }
      }

      const prior = saved?.load()
      const record = prior
        ? input || prior.state.clock
          ? structuredClone(prior)
          : prior
        : { state: initialState(data), version: 0 }
      if (input && input.version !== record.version) return 'conflict'
      const outcome: { accepted: boolean; changed: boolean; error?: Failure } =
        write && 'mutation' in write
          ? processMutation(record.state, write.mutation, instant)
          : processAgenda(record.state, write?.legacy, instant)
      const { changed, accepted } = outcome
      const key = workspace ?? create ?? newId()
      // Los vencimientos se conservan aunque la operación solicitada ya no sea válida.
      if (changed) {
        record.version++
        if (!(await repository.save(key, saved?.revision ?? null, record, prior?.state))) {
          if (input) return 'conflict'
          continue
        }
      }
      if (!accepted) return outcome.error ?? 'rejected'
      // La consulta de sesión comparte los cierres sin construir los índices de la agenda.
      const read = () => {
        const view = snapshot(record.state)
        if (!input && saved && !record.state.clock && !changed) {
          cached = {
            workspace: key,
            revision: saved.revision,
            version: record.version,
            state: record.state,
            read: view,
          }
        }
        return view
      }
      return { workspace: key, version: record.version, state: record.state, read, serverNow: now() }
    }
    return 'conflict'
  }

  async function execute({ workspace, query, appointment, input }: Operation): Promise<AgendaResponse | Failure> {
    const result = await resolve(workspace, input && { legacy: input })
    if (typeof result === 'string') return result
    const { workspace: key, version, serverNow } = result
    const view = result.read()
    return { ...view(query, input?.id ?? appointment), workspace: key, version, serverNow }
  }

  async function mutate(workspace: string, mutation: AgendaMutation, create = false) {
    const result = await resolve(create ? null : workspace, { mutation, create: create ? workspace : undefined })
    if (typeof result === 'string') return result
    const { state, serverNow, version } = result
    const metadata = { workspace, version, serverNow }
    if (mutation.action === 'clock') return { ...metadata, clock: state.clock }
    const id = mutation.id
    const row = state.agenda.find(entry => entry.cita_id === id)!
    const recovery = state.recoveries[id]
    const last = recovery?.offers.at(-1)
    const offer = last?.reply === 'pending' ? { id: id + ':' + last.paciente_id, paciente_id: last.paciente_id } : null
    return {
      ...metadata,
      cita_id: id,
      estado: row.estado,
      recovery: recovery?.status ?? null,
      offer,
      replacement: recovery?.status === 'assigned' ? id + '-R' : null,
    }
  }

  async function session(workspace: string | null) {
    const result = await resolve(workspace)
    if (typeof result === 'string') return result
    return { workspace, version: result.version, serverNow: result.serverNow }
  }

  return {
    execute,
    mutate,
    session,
    current: (workspace: string | null) => resolve(workspace),
    configured: repository !== null,
  }
}

export type AgendaService = ReturnType<typeof createAgendaService>
