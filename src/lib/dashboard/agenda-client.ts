import type { AgendaAction, AgendaState, DemoData } from '../agenda-types.ts'
import type { AgendaResponse, AgendaResult, AgendaView } from '../agenda-query.ts'
import { agendaReader, parseQuery } from '../agenda-query.ts'
import { initialState } from '../agenda.ts'
import { offlineSession } from '../offline-session.ts'
import { availableStorage } from './workspace.ts'

export const offlineKey = 'cupo-clinico-offline-v2'

type RequestOptions =
  | { appointment?: string, input?: never }
  | { input: AgendaAction, version: number, fresh: boolean, appointment?: never }

type Result =
  | { view: AgendaView | AgendaResponse, state: AgendaState }
  | { message: string, missing?: boolean, refresh?: boolean }

export function createAgendaClient(data?: DemoData) {
  const local = data && offlineSession(data, offlineKey, availableStorage(), navigator.locks)
  const snapshot = data && agendaReader(data)
  const initial = local?.initial ?? initialState({ agenda: [], lista_espera: [] })

  async function request(params: URLSearchParams, options: RequestOptions = {}): Promise<Result> {
    const { input, appointment } = options
    const fresh = input ? options.fresh : false
    if (local && snapshot) {
      const query = parseQuery(params)
      if (!query) return { message: 'Revisa las fechas, el grupo y la paginación.' }
      const result = await local.run(input, fresh)
      if (!result.accepted) {
        return { refresh: true, message: result.conflict ? 'La agenda cambió en otra pestaña. Revisa el estado actualizado.' : '' }
      }
      return { view: snapshot(result.state)(query, input?.id ?? appointment), state: result.state }
    }

    const query = new URLSearchParams(params)
    if (fresh) query.delete('workspace')
    if (appointment) query.set('appointment', appointment)
    const response = await fetch('/api/agenda?' + query, input ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, version: fresh ? 0 : options.version }),
    } : undefined)
    const payload: AgendaResult = await response.json()
    if ('message' in payload) {
      return { message: payload.message, missing: response.status === 404, refresh: [409, 422].includes(response.status) }
    }
    return { view: payload, state: payload.state }
  }

  return { initial, request }
}
