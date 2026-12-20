import { parseCursor } from '../waiting-cursor.ts'
import { measure } from '../timing.ts'
import type { APIRoute } from 'astro'
import { z } from 'zod'
import { getAgendaService, getDatabase } from '../agenda-api.ts'
import type { ReadQuery } from '../waiting-cursor.ts'
import { resourceReader } from '../services/resource-service.ts'
import type { Resource } from '../../src/lib/agenda-query.ts'
import { parseQuery, resourceFilters } from '../../src/lib/agenda-query.ts'
import { apiError, apiSuccess, identifier } from './http.ts'

const reader = resourceReader({ database: getDatabase, service: getAgendaService, now: Date.now })
const extraFilters = z.object({
  search: z.string().optional(),
  center: identifier.optional(),
  appointment: identifier.optional(),
  priority: z.enum(['Alta', 'Media', 'Baja']).optional(),
  reply: z.enum(['pending', 'accepted', 'rejected', 'unanswered', 'unavailable']).optional(),
})

export function resourceQuery(resource: Resource, params: URLSearchParams, id = ''): ReadQuery | null {
  const allowed = new Set<string>(['workspace', ...resourceFilters[resource]])
  for (const [name, value] of params) {
    if (
      !allowed.delete(name) ||
      !value.trim() ||
      value.length > (name === 'cursor' ? 2048 : 100) ||
      value.includes('\0')
    )
      return null
  }
  if (['appointment', 'events', 'candidates'].includes(resource) && !identifier.safeParse(id).success) return null
  const extra = extraFilters.safeParse(Object.fromEntries(params))
  const query = parseQuery(params)
  if (!query || !extra.success || query.desde?.startsWith('0000') || query.hasta?.startsWith('0000')) return null
  const result = { ...query, ...extra.data, resource, id }
  const token = params.get('cursor')
  if (!token) return result
  const cursor = parseCursor(token, params.get('workspace'), result)
  return cursor ? { ...result, cursor } : null
}

export async function readResource(
  request: Request,
  workspace: string | null,
  resource: Resource,
  id?: string,
  read = reader,
) {
  if (!['GET', 'HEAD'].includes(request.method)) return apiError('method', 'GET, HEAD')
  const query = resourceQuery(resource, new URL(request.url).searchParams, id)
  if (!query) return apiError('invalidQuery')
  try {
    const result = await measure('read', () => read(workspace, query))
    if (typeof result === 'string') return apiError(result)
    if (typeof result.data === 'string') return apiError(result.data)
    return await measure('json', () => apiSuccess(result.data, resource === 'session' ? undefined : result.meta))
  } catch {
    return apiError('unavailable')
  }
}

export function resourceRoute(resource: Resource): APIRoute {
  return ({ request, locals, params }) => readResource(request, locals.workspace, resource, params.id)
}
