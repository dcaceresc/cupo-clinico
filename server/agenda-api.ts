import type { AgendaResult } from '../src/lib/agenda-query.ts'
import type { AgendaStore } from './store.ts'
import type { AgendaRequest, AgendaState } from '../src/lib/agenda-types.ts'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import data from '../src/data/demo.json' with { type: 'json' }
import { initialState, knownAction, processAgenda } from '../src/lib/agenda.ts'
import { agendaReader, parseQuery } from '../src/lib/agenda-query.ts'
import { fileStore, redisStore } from './store.ts'

const headers = { 'Cache-Control': 'no-store' }
const reply = (body: AgendaResult, status = 200) => Response.json(body, { status, headers })
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const snapshot = agendaReader(data)
const initial = snapshot(initialState(data))

export function agendaAPI(store: AgendaStore | null, now = Date.now) {
  // Reutilizar la sesión solo si su contenido serializado coincide, incluso con escrituras concurrentes.
  let cached: { raw: string | null, version: number, read: ReturnType<typeof snapshot> } | undefined
  return async function handle(request: Request) {
    const params = new URL(request.url).searchParams
    const key = params.get('workspace')
    const query = parseQuery(params)
    if (!query) return reply({ message: 'Revisa las fechas, el grupo y la paginación.' }, 400)
    const appointment = params.get('appointment') ?? undefined
    if (request.method === 'GET' && !key) return reply({ ...initial(query, appointment), version: 0, serverNow: now() })
    if (key && !idPattern.test(key)) return reply({ message: 'Identificador de sesión inválido.' }, 400)
    if (request.method === 'GET' || request.method === 'POST') {
      if (!store) return reply({ message: 'Configura el almacenamiento de la API.' }, 503)
    } else {
      return reply({ message: 'Método no permitido.' }, 405)
    }

    try {
      let input: AgendaRequest | undefined
      if (request.method === 'POST') {
        if (!(request.headers.get('content-type') || '').startsWith('application/json')) {
          return reply({ message: 'Usa application/json.' }, 415)
        }
        const raw = await request.text()
        if (raw.length > 2_048) return reply({ message: 'Solicitud demasiado grande.' }, 413)
        try {
          input = JSON.parse(raw)
        } catch {
          return reply({ message: 'JSON inválido.' }, 400)
        }
        if (!input || typeof input.action !== 'string' || !knownAction(input.action)
            || (!['clock', 'tick'].includes(input.action) && typeof input.id !== 'string')
            || !Number.isSafeInteger(input.version)) return reply({ message: 'Acción inválida.' }, 400)
      }
      const conflict = () => reply({ message: 'La agenda cambió. Revisa el estado actualizado.' }, 409)
      const detailId = input?.id ?? appointment
      // Si otra petición guarda los vencimientos primero, releer sin repetir acciones del usuario.
      for (let attempt = 0; attempt < 3; attempt++) {
        const before = key ? await store.read(key) : null
        if (key && !before) return reply({ message: 'Sesión de demostración inexistente.' }, 404)
        const instant = now()
        if (!input && key && cached?.raw === before) {
          return reply({ workspace: key, version: cached.version, ...cached.read(query, detailId), serverNow: instant })
        }

        const record: { state: AgendaState, version: number } = before ? JSON.parse(before) : { state: initialState(data), version: 0 }
        if (input && input.version !== record.version) return conflict()
        const { changed, accepted } = processAgenda(record.state, input, instant)
        const workspace = key ?? randomUUID()
        if (changed) {
          record.version++
          if (!await store.compareAndSet(workspace, before, JSON.stringify(record))) {
            if (input) return conflict()
            continue
          }
        }
        if (!accepted) return reply({ message: 'El estado de la cita o el horario no permite este cambio.' }, 422)
        const read = snapshot(record.state)
        if (!input && !record.state.clock) cached = { raw: before, version: record.version, read }
        return reply({ workspace, version: record.version, ...read(query, detailId), serverNow: now() })
      }
      return conflict()
    } catch {
      return reply({ message: 'No se pudo acceder al almacenamiento de la agenda.' }, 503)
    }
  }
}

const redisURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
const store = redisURL && redisToken ? redisStore(redisURL, redisToken)
  : process.env.VERCEL ? null : fileStore(process.env.CUPO_STORE_DIRECTORY || join(process.cwd(), '.cupo-data'))

export const handleAgenda = agendaAPI(store)
