import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import data from '../src/data/demo.json' with { type: 'json' }
import { cancel, initialState, respond, transition } from '../src/lib/agenda.mjs'
import { agendaReader, parseQuery } from '../src/lib/agenda-query.mjs'
import { fileStore, redisStore } from './store.mjs'

const headers = { 'Cache-Control': 'no-store' }
const reply = (body, status = 200) => Response.json(body, { status, headers })
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const actions = {
  cancel: (state, input) => cancel(state, input.id, input.at),
  respond: (state, input) => respond(state, input.id, input.reply, input.at),
  transition: (state, input) => transition(state, input.id, input.status, input.at),
}

const snapshot = agendaReader(data)
const initial = snapshot(initialState(data))

export function agendaAPI(store) {
  // Reutilizar la sesión solo si su contenido serializado coincide, incluso con escrituras concurrentes.
  let cached
  return async function handle(request) {
    const params = new URL(request.url).searchParams
    const key = params.get('workspace')
    const query = parseQuery(params)
    if (!query) return reply({ message: 'Revisa las fechas, el grupo y la paginación.' }, 400)
    if (request.method === 'GET' && !key) return reply({ ...initial(query), version: 0 })
    if (key && !idPattern.test(key)) return reply({ message: 'Identificador de sesión inválido.' }, 400)
    if (request.method === 'GET' || request.method === 'POST') {
      if (!store) return reply({ message: 'Configura el almacenamiento de la API.' }, 503)
    } else {
      return reply({ message: 'Método no permitido.' }, 405)
    }

    try {
      const before = key ? await store.read(key) : null
      if (key && !before) return reply({ message: 'Sesión de demostración inexistente.' }, 404)
      if (request.method === 'GET' && cached?.raw === before)
        return reply({ workspace: key, version: cached.version, ...cached.read(query) })
      const record = before ? JSON.parse(before) : { state: initialState(data), version: 0 }
      if (request.method === 'GET') {
        cached = { raw: before, version: record.version, read: snapshot(record.state) }
        return reply({ workspace: key, version: cached.version, ...cached.read(query) })
      }
      if (!(request.headers.get('content-type') || '').startsWith('application/json')) {
        return reply({ message: 'Usa application/json.' }, 415)
      }
      const raw = await request.text()
      if (raw.length > 2_048) return reply({ message: 'Solicitud demasiado grande.' }, 413)
      let input
      try {
        input = JSON.parse(raw)
      } catch {
        return reply({ message: 'JSON inválido.' }, 400)
      }
      if (!input || typeof input.action !== 'string' || !Object.hasOwn(actions, input.action)
          || typeof input.id !== 'string'
          || !Number.isSafeInteger(input.version)) return reply({ message: 'Acción inválida.' }, 400)
      if (input.version !== record.version) return reply({ message: 'La agenda cambió. Revisa el estado actualizado.' }, 409)
      if (!actions[input.action](record.state, input)) {
        return reply({ message: 'El estado de la cita o el horario no permite este cambio.' }, 422)
      }

      const workspace = key ?? randomUUID()
      record.version++
      if (!await store.compareAndSet(workspace, before, JSON.stringify(record))) {
        return reply({ message: 'La agenda cambió. Revisa el estado actualizado.' }, 409)
      }
      return reply({ workspace, version: record.version, ...snapshot(record.state)(query, input.id) })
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
