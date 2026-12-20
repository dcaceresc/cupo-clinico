import type { AgendaMutation, AgendaState, ClockView } from '../../src/lib/agenda-types.ts'

export type Failure = 'missingAppointment' | 'missingOffer' | 'missingSlot' | 'missingSession' | 'conflict' | 'rejected'

export function agendaOperations(
  resolve: (
    workspace: string,
    input?: AgendaMutation,
    create?: boolean,
  ) => Promise<
    | Failure
    | {
        state: AgendaState
        version: number
        serverNow: number
        clockView?: ClockView
        newEvents?: AgendaState['events']
      }
  >,
) {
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
      ...(offer && last ? { pendingOffer: { ...last, ...offer, cita_id: id } } : {}),
      ...(result.newEvents ? { newEvents: result.newEvents } : {}),
      ...(result.clockView ? { clockView: result.clockView } : {}),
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

export type AgendaService = ReturnType<typeof agendaOperations>
