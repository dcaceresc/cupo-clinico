import type { Database } from './db/connection.ts'
import { postgresAgendas } from './repositories/postgres-agendas.ts'
import { readTemplate } from './repositories/postgres-read.ts'
import { createAgendaService } from './services/agenda-service.ts'

export async function postgresService(db: Database, now = Date.now) {
  return createAgendaService({ data: await readTemplate(db), repository: postgresAgendas(db), now })
}
