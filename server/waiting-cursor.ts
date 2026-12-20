import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ResourceQuery } from '../src/lib/agenda-query.ts'

const code = z
  .string()
  .min(1)
  .max(100)
  .refine(value => !value.includes('\0'))
const boundary = z.tuple([
  z.enum(['Alta', 'Media', 'Baja']),
  z.iso.date().refine(value => !value.startsWith('0000')),
  code,
  code,
  code,
])
const schema = z.tuple([z.string(), z.int().nonnegative().max(2147483647), z.enum(['next', 'previous']), boundary])
export type ReadQuery = ResourceQuery & { cursor?: WaitingCursor }
export type WaitingCursor = { version: number; direction: 'next' | 'previous'; values: z.infer<typeof boundary> }

// La huella evita reutilizar una posición con otros filtros. La consulta siempre valida el ámbito por separado.
function scope(workspace: string | null, q: ResourceQuery, page: number) {
  const fields = [workspace, page, q.limit, q.center, q.patient, q.specialty, q.priority]
  return createHash('sha256').update(JSON.stringify(fields)).digest('base64url')
}

export function parseCursor(token: string, workspace: string | null, q: ResourceQuery): WaitingCursor | null {
  if (!/^[\w-]{1,2048}$/.test(token)) return null
  try {
    const [key, version, direction, values] = schema.parse(JSON.parse(Buffer.from(token, 'base64url').toString('utf8')))
    if (key !== scope(workspace, q, q.page)) return null
    return { version, direction, values }
  } catch {
    return null
  }
}

export function waitingCursors(
  workspace: string | null,
  q: ResourceQuery,
  version: number,
  page: { items: Record<string, unknown>[]; pagination: { page: number; total: number } },
) {
  const {
    items,
    pagination: { page: current, total },
  } = page
  function token(direction: WaitingCursor['direction'], row: Record<string, unknown>, target: number) {
    const values = boundary.safeParse([
      row.prioridad,
      row.fecha_ingreso,
      row.paciente_id,
      row.centro_id,
      row.especialidad_codigo,
    ])
    if (!values.success) return
    return Buffer.from(JSON.stringify([scope(workspace, q, target), version, direction, values.data])).toString(
      'base64url',
    )
  }
  return {
    nextCursor: current * q.limit < total && items.length ? token('next', items.at(-1)!, current + 1) : undefined,
    previousCursor: current > 1 && items.length ? token('previous', items[0], current - 1) : undefined,
  }
}
