import { waitingCursors } from '../waiting-cursor.ts'
import { sql } from 'drizzle-orm'
import type { Database, Transaction } from '../db/connection.ts'
import type { Appointment } from '../../src/lib/agenda-types.ts'
import type { ReadQuery } from '../waiting-cursor.ts'
import { pagination } from '../../src/lib/agenda-query.ts'
import { needsClockRefresh, simulatedTime } from '../../src/lib/simulation-time.ts'
import { templateId } from '../db/rows.ts'
import { clockFields, sessionSource, storedClock } from './agenda-sql.ts'
import type { ClockRow } from './agenda-sql.ts'
import { projection } from './resource-projections.ts'
import type { PageResult } from './resource-projections.ts'

type Projection =
  | PageResult
  | (Appointment & { risk: boolean })
  | Record<'released' | 'assigned' | 'late' | 'exhausted' | 'previous' | 'missed', number>

function pageResult({ items, total, counts }: PageResult, q: ReadQuery) {
  if (q.resource === 'offers') {
    for (const row of items) {
      if (!row.respondedAt) delete row.respondedAt
      if (!row.answeredBy) delete row.answeredBy
    }
  }
  const info = pagination(total, q)
  return { items, pagination: counts ? { ...info, counts } : info }
}

// El recurso, la versión y el reloj comparten la instantánea de una sola sentencia.
export async function postgresResource(
  db: Database | Transaction,
  workspace: string | null,
  q: ReadQuery,
  now: number,
) {
  const key = workspace ?? templateId
  const [row] = (
    await db.execute<ClockRow & { version: number; result: Projection | null }>(sql`
    select ${projection(key, q)} as result, s.version, ${clockFields(q.resource === 'clock')}
    ${sessionSource} where s.id=${key}`)
  ).rows
  if (!row) return null
  const clock = storedClock(row)
  const simulatedAt = simulatedTime(clock, now)
  if (needsClockRefresh(clock ?? null, row.deadline, simulatedAt)) return 'expired' as const
  const meta = { version: row.version, serverNow: now }
  if (q.resource === 'session') return { data: { workspace, ...meta }, meta }
  if (q.resource === 'clock')
    return { data: { pendingCount: row.pending, clock: clock ?? null, simulatedAt, nextCloseAt: row.deadline }, meta }
  if (!row.result)
    return { data: q.resource === 'candidates' ? ('missingSlot' as const) : ('missingAppointment' as const), meta }
  if (!('items' in row.result)) return { data: row.result, meta }
  const data = pageResult(row.result, q)
  if (q.resource === 'waiting') return { data, meta: { ...meta, ...waitingCursors(workspace, q, row.version, data) } }
  return { data, meta }
}
