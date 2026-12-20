import { randomUUID } from 'node:crypto'
import type { Database } from './db/connection.ts'
import { agendaHandler } from './agenda-http.ts'
import { routeSessions, type AgendaRepository } from './repositories/agenda-repository.ts'
import { postgresAgendas } from './repositories/postgres-agendas.ts'
import { readTemplate } from './repositories/postgres-read.ts'
import { createAgendaService } from './services/agenda-service.ts'

export async function postgresService(
  db: Database,
  previous: AgendaRepository | null = null,
  now = Date.now,
  rollback = false,
) {
  const data = await readTemplate(db)
  const primary = postgresAgendas(db)
  if (rollback && !previous) throw new Error('Missing rollback storage.')
  const repository = previous ? routeSessions(primary, previous, rollback ? 'previous' : 'primary') : primary
  return createAgendaService({ data, repository, now, newId: randomUUID })
}

export async function postgresAPI(...args: Parameters<typeof postgresService>) {
  return agendaHandler(await postgresService(...args))
}
