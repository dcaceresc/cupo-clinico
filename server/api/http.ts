import { z } from 'zod'
import type { ErrorCode } from './errors.ts'
import { errors } from './errors.ts'

const headers = { 'Cache-Control': 'no-store' }
const workspaceId = z.uuidv4().regex(/^[0-9a-f-]+$/)

export function sessionContext(params: URLSearchParams) {
  const ids = params.getAll('workspace')
  if (!ids.length) return { workspace: null }
  const parsed = workspaceId.safeParse(ids[0])
  if (ids.length !== 1 || !parsed.success) return apiError('invalidSession')
  return { workspace: parsed.data }
}

export function apiSuccess<T>(data: T) {
  return Response.json({ data }, { headers })
}

export function apiError(code: ErrorCode, allow?: string) {
  const [status, message] = errors[code]
  return Response.json({ error: { code, message } }, {
    status, headers: allow ? { ...headers, Allow: allow } : headers,
  })
}
