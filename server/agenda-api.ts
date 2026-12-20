import { postgresService } from './postgres-api.ts'
import { connect, neonConfig } from './db/connection.ts'
import { connectLocal } from './db/local.ts'
import type { AgendaStore } from './store.ts'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import data from '../src/data/demo.json' with { type: 'json' }
import { fileStore, redisStore } from './store.ts'
import { storedAgendas } from './repositories/agenda-repository.ts'
import { createAgendaService } from './services/agenda-service.ts'
import { agendaHandler, failure } from './agenda-http.ts'

function legacyService(store: AgendaStore | null, now = Date.now) {
  const repository = store && storedAgendas(store)
  return createAgendaService({ repository, data, now, newId: randomUUID })
}

export function agendaAPI(store: AgendaStore | null, now = Date.now) {
  return agendaHandler(legacyService(store, now))
}

const redisURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
const store = redisURL && redisToken ? redisStore(redisURL, redisToken)
  : process.env.VERCEL ? null : fileStore(process.env.CUPO_STORE_DIRECTORY || join(process.cwd(), '.cupo-data'))

// Mantener el motor actual hasta habilitar PostgreSQL explícitamente en cada entorno.
const legacy = legacyService(store)
let pending: Promise<typeof legacy> | undefined

async function setupPostgres(mode: string) {
  if (mode === 'local' && process.env.VERCEL) throw new Error('Local database unavailable on Vercel.')
  if (mode === 'local' && !process.env.CUPO_DB_PASSWORD) process.loadEnvFile('.env.db')
  if (mode === 'neon' && !process.env.VERCEL && !process.env.DATABASE_URL) process.loadEnvFile('.env.local')
  const connection = mode === 'local' ? connectLocal('development') : connect(neonConfig(process.env.DATABASE_URL))
  try {
    return await postgresService(connection.db, store && storedAgendas(store), Date.now, process.env.CUPO_ROLLBACK === 'true')
  } catch (error) {
    await connection.close()
    throw error
  }
}

export async function getAgendaService() {
  const mode = process.env.CUPO_STORAGE ?? 'legacy'
  if (mode === 'legacy') return legacy
  if (mode !== 'local' && mode !== 'neon') return null
  pending ??= setupPostgres(mode).catch(error => {
    pending = undefined
    throw error
  })
  return pending
}

export async function handleAgenda(request: Request) {
  try {
    const service = await getAgendaService()
    return service ? await agendaHandler(service)(request) : failure('unconfigured')
  } catch {
    return failure('unavailable')
  }
}
