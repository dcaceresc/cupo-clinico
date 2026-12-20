import type {
  AgendaMutation,
  AgendaState,
  ClockView,
  DemoData,
  NextStatus,
  Offer,
  Recovery,
  WaitingEntry,
} from '../agenda-types.ts'
import type { AgendaView, Group } from '../agenda-query.ts'
import { parseQuery } from '../agenda-query.ts'
import { memoryResource } from '../memory-resources.ts'
import { offlineSession } from '../offline-session.ts'
import { availableStorage } from './workspace.ts'

export const offlineKey = 'cupo-clinico-offline-v2'
export type AgendaRow = AgendaView['state']['agenda'][number]
type Page<T> = { items: T[]; pagination: { page: number; limit: number; total: number } }
export type Meta = {
  nextCursor?: string
  previousCursor?: string
  version: number
  serverNow: number
  generation?: number
}
export type Session = Meta & { workspace: string | null }
export type Change = Exclude<AgendaMutation, { action: 'offer' }>
export type Outcome = Session & {
  recovery?: Recovery['status'] | null
  pendingOffer?: Resources['offers']['items'][number]
  cita_id?: string
  estado?: AgendaRow['estado']
  newEvents?: AgendaState['events']
  clockView?: ClockView
  offer?: { id: string; paciente_id: string } | null
}
export interface Resources {
  session: Session
  clock: ClockView
  appointments: Page<AgendaRow> & { pagination: { counts: Record<Group, number> } }
  appointment: AgendaRow
  events: Page<AgendaState['events'][number]>
  waiting: Page<WaitingEntry>
  slots: Page<AgendaView['slots'][number] & Pick<AgendaRow, 'centro_id'> & Pick<Offer, 'priority' | 'paciente_id'>>
  offers: Page<Offer & { cita_id: string; id: string }>
  metrics: Record<'released' | 'assigned' | 'late' | 'exhausted' | 'previous' | 'missed', number>
  reminders: Page<AgendaView['report']['reminders'][number]>
  specialties: Page<{ especialidad: string }>
  professionals: Page<{ profesional_id: string }>
  boxes: Page<{ box: string }>
  centers: Page<DemoData['centros'][number]>
}
export type Name = keyof Resources
export type Params = {
  id?: string
  page?: number
  limit?: number
  group?: Group
  desde?: string
  hasta?: string
  center?: string
  specialty?: string
  professional?: string
  box?: string
  patient?: string
  search?: string
  appointment?: string
  reply?: string
}

const paths = {
  waiting: 'waiting-list',
  metrics: 'reports/metrics',
  reminders: 'reports/reminders',
  specialties: 'catalogs/specialties',
  professionals: 'catalogs/professionals',
  boxes: 'catalogs/boxes',
  centers: 'catalogs/centers',
  clock: 'clock',
  session: 'session',
  appointments: 'appointments',
  offers: 'offers',
  slots: 'slots',
}
const actions: Record<NextStatus, string> = {
  confirmada: 'confirm',
  llego: 'arrival',
  atendida: 'attend',
  no_asistio: 'no-show',
  cancelada: 'cancel',
}

export class ApiError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

async function request<T>(path: string, query: URLSearchParams, options: RequestInit) {
  const response = await fetch('/api/v1/' + path + (query.size ? '?' + query : ''), { ...options, cache: 'no-store' })
  const body: { data: T; meta?: Meta; error?: { code: string; message: string } } = await response.json()
  if (body.error) throw new ApiError(body.error.code, body.error.message)
  if (!response.ok) throw new Error('No se pudo consultar la agenda.')
  return body
}

export function createAgendaClient(data?: DemoData) {
  const local = data && offlineSession(data, offlineKey, availableStorage(), navigator.locks)
  async function read<K extends Name>(
    workspace: string | null,
    name: K,
    params: Params,
    signal: AbortSignal,
    cursor?: string,
  ) {
    const { id = '', ...fields } = params
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && String(value).trim()) query.set(key, String(value).trim())
    }
    if (local && data) {
      const { state, version, generation } = await local.run()
      signal.throwIfAborted()
      const meta = { version, generation, serverNow: Date.now() }
      const value =
        name === 'session'
          ? { ...meta, workspace }
          : memoryResource(
              data,
              state,
              { ...Object.fromEntries(query), ...parseQuery(query)!, resource: name, id },
              meta.serverNow,
            )
      if (typeof value === 'string') throw new ApiError(value, 'No se encontró el registro.')
      return { data: value as Resources[K], meta }
    }
    if (cursor && name === 'waiting') query.set('cursor', cursor)
    if (workspace) query.set('workspace', workspace)
    const path =
      name === 'appointment' || name === 'events'
        ? 'appointments/' + encodeURIComponent(id) + (name === 'events' ? '/events' : '')
        : paths[name as keyof typeof paths]
    return request<Resources[K]>(path, query, { signal })
  }

  async function write(workspace: string | null, change: Change, fresh = false): Promise<Outcome> {
    if (local) {
      const { accepted, conflict, state, version: savedVersion, generation } = await local.run(change, fresh)
      if (!accepted)
        throw new ApiError(
          conflict ? 'conflict' : 'rejected',
          conflict
            ? 'La agenda cambió en otra pestaña. Revisa el estado actualizado.'
            : 'No se pudo aplicar la operación.',
        )
      const recovery = change.action !== 'clock' ? state.recoveries[change.id] : undefined
      const pending = recovery?.offers.at(-1)
      return {
        workspace,
        version: savedVersion,
        generation,
        serverNow: Date.now(),
        recovery: recovery?.status,
        offer:
          change.action !== 'clock' && pending?.reply === 'pending'
            ? { id: change.id + ':' + pending.paciente_id, paciente_id: pending.paciente_id }
            : null,
      }
    }
    const send = async (path: string, body: object, key?: string) => {
      const params = new URLSearchParams(key ? { workspace: key } : {})
      return (
        await request<Outcome>(path, params, {
          method: path === 'clock' ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).data
    }
    const { version } = change
    if (change.action === 'clock') {
      return !workspace || fresh
        ? send('session/reset', { workspace: crypto.randomUUID(), at: change.at })
        : send('clock', { at: change.at, version }, workspace)
    }
    if (change.action === 'reply') {
      if (!workspace) throw new ApiError('missingSession', 'La oferta requiere una sesión activa.')
      const id = encodeURIComponent(change.id + ':' + change.patient)
      return send('offers/' + id + '/response', { version, reply: change.reply }, workspace)
    }
    return send(
      'appointments/' + encodeURIComponent(change.id) + '/' + actions[change.status],
      workspace ? { version } : { version: 0, create: true },
      workspace ?? crypto.randomUUID(),
    )
  }

  return { read, write, offline: Boolean(local) }
}

export type AgendaClient = ReturnType<typeof createAgendaClient>
