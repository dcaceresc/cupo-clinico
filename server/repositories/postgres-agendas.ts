import { and, lt, ne } from 'drizzle-orm'
import type { Database } from '../db/connection.ts'
import { templateId } from '../db/rows.ts'
import { sessions } from '../db/schema.ts'

export async function pruneSessions(db: Database, before: Date) {
  const result = await db.delete(sessions).where(and(ne(sessions.id, templateId), lt(sessions.updatedAt, before)))
  return result.rowCount
}
