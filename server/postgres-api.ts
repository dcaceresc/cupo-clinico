import type { Database } from './db/connection.ts'
import { postgresAgenda } from './services/postgres-agenda.ts'

export async function postgresService(db: Database, now = Date.now) {
  return postgresAgenda(db, now)
}
