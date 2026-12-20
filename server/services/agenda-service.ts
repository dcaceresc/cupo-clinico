import type { AgendaMutation, DemoData } from '../../src/lib/agenda-types.ts'
import type { AgendaRepository } from '../repositories/agenda-repository.ts'
import { initialState, processAgenda, processMutation } from '../../src/lib/agenda.ts'

interface Dependencies {
  repository: AgendaRepository
  data: DemoData
  now: () => number
}

type Failure = 'missingAppointment' | 'missingOffer' | 'missingSlot' | 'missingSession' | 'conflict' | 'rejected'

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

  async function mutate(workspace: string, mutation: AgendaMutation, create = false) {
    const result = await resolve(workspace, mutation, create)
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

  async function session(workspace: string) {
    const result = await resolve(workspace)
    if (typeof result === 'string') return result
    return { workspace, version: result.version, serverNow: result.serverNow }
  }

  return { mutate, session }
}

export type AgendaService = ReturnType<typeof createAgendaService>
