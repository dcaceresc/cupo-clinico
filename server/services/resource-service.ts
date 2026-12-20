import type { AgendaService } from './agenda-service.ts'
import type { Database } from '../db/connection.ts'
import type { ResourceQuery } from '../../src/lib/agenda-query.ts'
import data from '../../src/data/demo.json' with { type: 'json' }
import { memoryResource } from '../../src/lib/memory-resources.ts'
import { postgresResource } from '../repositories/postgres-resources.ts'

interface Dependencies {
  database: () => Database | null
  legacy: AgendaService
  service: () => Promise<AgendaService | null>
  now: () => number
}

export function resourceReader({ database, legacy, service, now }: Dependencies) {
  return async function read(workspace: string | null, query: ResourceQuery) {
    const db = database()
    if (db) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const result = await postgresResource(db, workspace, query, now())
        if (!result) {
          if (!workspace) return 'unavailable' as const
          if (!legacy.configured) return 'missingSession' as const
          break
        }
        if (result !== 'expired') return result
        // Cerrar fuera de la transacción de lectura y volver a leer una versión coherente.
        const agenda = await service()
        if (!agenda) return 'unconfigured' as const
        const updated = await agenda.session(workspace)
        if (typeof updated === 'string') return updated
        if (attempt === 2) return 'conflict' as const
      }
    }

    const record = await legacy.current(workspace)
    if (typeof record === 'string') return record
    const meta = { version: record.version, serverNow: record.serverNow }
    const value =
      query.resource === 'session'
        ? { workspace, ...meta }
        : memoryResource(data, record.state, query, record.serverNow)
    return { data: value, meta }
  }
}
