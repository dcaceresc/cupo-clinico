import type { AgendaStore } from './store.ts'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import data from '../src/data/demo.json' with { type: 'json' }
import { fileStore, redisStore } from './store.ts'
import { storedAgendas } from './repositories/agenda-repository.ts'
import { createAgendaService } from './services/agenda-service.ts'
import { agendaHandler } from './agenda-http.ts'

export function agendaAPI(store: AgendaStore | null, now = Date.now) {
  const repository = store && storedAgendas(store)
  const service = createAgendaService({ repository, data, now, newId: randomUUID })
  return agendaHandler(service)
}

const redisURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
const store = redisURL && redisToken ? redisStore(redisURL, redisToken)
  : process.env.VERCEL ? null : fileStore(process.env.CUPO_STORE_DIRECTORY || join(process.cwd(), '.cupo-data'))

export const handleAgenda = agendaAPI(store)
