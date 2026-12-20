import type { AgendaRequest } from '../src/lib/agenda-types.ts'
import type { AgendaResult } from '../src/lib/agenda-query.ts'
import type { AgendaService } from './services/agenda-service.ts'
import { knownAction } from '../src/lib/agenda.ts'
import { parseQuery } from '../src/lib/agenda-query.ts'

const errors = {
  invalidQuery: [400, 'Revisa las fechas, el grupo y la paginación.'],
  invalidSession: [400, 'Identificador de sesión inválido.'],
  invalidJson: [400, 'JSON inválido.'],
  invalidAction: [400, 'Acción inválida.'],
  missingSession: [404, 'Sesión de demostración inexistente.'],
  method: [405, 'Método no permitido.'],
  conflict: [409, 'La agenda cambió. Revisa el estado actualizado.'],
  tooLarge: [413, 'Solicitud demasiado grande.'],
  contentType: [415, 'Usa application/json.'],
  rejected: [422, 'El estado de la cita o el horario no permite este cambio.'],
  unconfigured: [503, 'Configura el almacenamiento de la API.'],
  unavailable: [503, 'No se pudo acceder al almacenamiento de la agenda.'],
} as const

const headers = { 'Cache-Control': 'no-store' }
const reply = (body: AgendaResult, status = 200) => Response.json(body, { status, headers })
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function failure(code: keyof typeof errors) {
  const [status, message] = errors[code]
  return reply({ message }, status)
}

async function parseBody(request: Request): Promise<AgendaRequest | Response> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return failure('contentType')
  const raw = await request.text()
  if (raw.length > 2_048) return failure('tooLarge')
  let input: AgendaRequest
  try {
    input = JSON.parse(raw)
  } catch {
    return failure('invalidJson')
  }
  if (!input || typeof input.action !== 'string' || !knownAction(input.action)
    || (!['clock', 'tick'].includes(input.action) && typeof input.id !== 'string')
    || !Number.isSafeInteger(input.version)) return failure('invalidAction')
  return input
}

export function agendaHandler({ execute, configured }: AgendaService) {
  return async function handle(request: Request) {
    const params = new URL(request.url).searchParams
    const workspace = params.get('workspace') || null
    const query = parseQuery(params)
    if (!query) return failure('invalidQuery')
    if (workspace && !idPattern.test(workspace)) return failure('invalidSession')
    if (request.method !== 'GET' && request.method !== 'POST') return failure('method')
    if (!configured && (workspace || request.method === 'POST')) return failure('unconfigured')

    try {
      const input = request.method === 'POST' ? await parseBody(request) : undefined
      if (input instanceof Response) return input
      const appointment = params.get('appointment') ?? undefined
      const result = await execute({ workspace, query, appointment, input })
      return typeof result === 'string' ? failure(result) : reply(result)
    } catch {
      return failure('unavailable')
    }
  }
}
