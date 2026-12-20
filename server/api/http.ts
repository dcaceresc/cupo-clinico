import { z } from 'zod'
import type { ErrorCode } from './errors.ts'
import { errors } from './errors.ts'

const headers = { 'Cache-Control': 'no-store' }
export const workspaceId = z.uuidv4().regex(/^[0-9a-f-]+$/)

export const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/)

export function sessionContext(params: URLSearchParams) {
  const ids = params.getAll('workspace')
  if (!ids.length) return { workspace: null }
  const parsed = workspaceId.safeParse(ids[0])
  if (ids.length !== 1 || !parsed.success) return apiError('invalidSession')
  return { workspace: parsed.data }
}

export function apiSuccess<T>(data: T, meta?: { version: number; serverNow: number }) {
  return Response.json({ data, meta }, { headers })
}

export function apiError(code: ErrorCode, allow?: string) {
  const [status, message] = errors[code]
  return Response.json(
    { error: { code, message } },
    {
      status,
      headers: allow ? { ...headers, Allow: allow } : headers,
    },
  )
}
