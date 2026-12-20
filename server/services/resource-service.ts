import type { AgendaService } from './agenda-service.ts'
import type { Database } from '../db/connection.ts'
import type { ResourceQuery } from '../../src/lib/agenda-query.ts'
import { postgresResource } from '../repositories/postgres-resources.ts'

interface Dependencies {
  database: () => Database
  service: () => Promise<AgendaService>
  now: () => number
}

export function resourceReader({ database, service, now }: Dependencies) {
  return async function read(workspace: string | null, query: ResourceQuery) {
    const db = database()
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await postgresResource(db, workspace, query, now())
      if (!result) return workspace ? ('missingSession' as const) : ('unavailable' as const)
      if (result !== 'expired') return result
      // Cerrar fuera de la transacción de lectura y volver a leer una versión coherente.
      const agenda = await service()
      if (!workspace) return 'unavailable' as const
      const updated = await agenda.session(workspace)
      if (typeof updated === 'string') return updated
    }
    return 'conflict' as const
  }
}
