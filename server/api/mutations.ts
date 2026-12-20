import { measure } from '../timing.ts'
import type { APIRoute } from 'astro'
import { z } from 'zod'
import type { AgendaMutation } from '../../src/lib/agenda-types.ts'
import { reference } from '../../src/lib/agenda.ts'
import { firstMinute, lastMinute, validTime } from '../../src/lib/simulation-time.ts'
import { getAgendaService } from '../agenda-api.ts'
import { apiError, apiSuccess, identifier, workspaceId } from './http.ts'
import { readResource } from './resources.ts'

const transitions = {
  confirm: 'confirmada',
  arrival: 'llego',
  attend: 'atendida',
  cancel: 'cancelada',
  'no-show': 'no_asistio',
} as const

type Operation = keyof typeof transitions | 'reset' | 'clock' | 'offer' | 'reply'
const at = z
  .string()
  .length(16)
  .refine(value => validTime(value) && value >= firstMinute && value <= lastMinute)
const version = z.int().nonnegative()
const resetBody = z.strictObject({ workspace: workspaceId, at: at.default(reference) })
const clockBody = z.strictObject({ version, at })
const versionBody = z.strictObject({ version })
const firstTransition = z.strictObject({ version: z.literal(0), create: z.literal(true) })
const replyBody = z.strictObject({ version, reply: z.enum(['accepted', 'rejected', 'unanswered']) })

function parseMutation(operation: Exclude<Operation, 'reset'>, id: string, body: unknown): AgendaMutation | null {
  if (operation === 'clock') {
    const parsed = clockBody.safeParse(body)
    return parsed.success ? { action: 'clock', ...parsed.data } : null
  }
  if (operation === 'reply') {
    const [appointment, patient, extra] = id.split(/:|%3a/i)
    if (extra !== undefined || !identifier.safeParse(appointment).success || !identifier.safeParse(patient).success)
      return null
    const parsed = replyBody.safeParse(body)
    return parsed.success ? { action: 'reply', id: appointment, patient, ...parsed.data } : null
  }
  const parsed = versionBody.safeParse(body)
  if (!identifier.safeParse(id).success || !parsed.success) return null
  if (operation === 'offer') return { action: 'offer', id, ...parsed.data }
  return { action: 'transition', id, status: transitions[operation], ...parsed.data }
}

async function jsonBody(request: Request): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return apiError('contentType')
  }
  if (Number(request.headers.get('content-length')) > 2048) return apiError('tooLarge')
  const reader = request.body?.getReader()
  if (!reader) return apiError('invalidJson')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let length = 0
  let raw = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 2048) {
        await reader.cancel()
        return apiError('tooLarge')
      }
      raw += decoder.decode(value, { stream: true })
    }
    return JSON.parse(raw + decoder.decode())
  } catch {
    return apiError('invalidJson')
  } finally {
    reader.releaseLock()
  }
}

export async function writeResource(
  request: Request,
  workspace: string | null,
  operation: Operation,
  id = '',
  service = getAgendaService,
) {
  const clock = operation === 'clock'
  if (request.method !== (clock ? 'PUT' : 'POST')) return apiError('method', clock ? 'GET, HEAD, PUT' : 'POST')
  const params = new URL(request.url).searchParams
  if (Array.from(params.keys()).some(key => key !== 'workspace')) return apiError('invalidQuery')
  if (operation === 'reset' ? workspace : !workspace) return apiError('invalidSession')
  const body = await measure('body', () => jsonBody(request))
  if (body instanceof Response) return body

  let input: AgendaMutation | null
  let create = operation === 'reset'
  if (operation === 'reset') {
    const parsed = resetBody.safeParse(body)
    if (!parsed.success) return apiError('invalidAction')
    workspace = parsed.data.workspace
    input = { action: 'clock', version: 0, at: parsed.data.at }
  } else if (operation in transitions && firstTransition.safeParse(body).success) {
    // La primera transición guarda la plantilla sin poner en marcha el reloj.
    create = true
    input = parseMutation(operation, id, { version: 0 })
  } else {
    input = parseMutation(operation, id, body)
  }
  if (!input || !workspace) return apiError('invalidAction')
  try {
    const key = workspace
    const result = await measure('write', async () => {
      const agenda = await service()
      return agenda.mutate(key, input, create)
    })
    return typeof result === 'string' ? apiError(result) : await measure('json', () => apiSuccess(result))
  } catch {
    return apiError('unavailable')
  }
}

export function mutationRoute(operation: Operation): APIRoute {
  return ({ request, locals, params }) => {
    if (operation === 'clock' && ['GET', 'HEAD'].includes(request.method)) {
      return readResource(request, locals.workspace, 'clock')
    }
    return writeResource(request, locals.workspace, operation, params.id)
  }
}
