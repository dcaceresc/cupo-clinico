import { postgresService } from './postgres-api.ts'
import { connect, neonConfig } from './db/connection.ts'
import { connectLocal } from './db/local.ts'

let connection: ReturnType<typeof connect> | undefined
let pending: ReturnType<typeof postgresService> | undefined

export function getDatabase() {
  if (connection) return connection.db
  const mode = process.env.CUPO_STORAGE ?? (process.env.VERCEL ? 'neon' : 'local')
  if (mode === 'neon') {
    if (!process.env.VERCEL && !process.env.DATABASE_URL) process.loadEnvFile('.env.local')
    const config = neonConfig(process.env.DATABASE_URL)
    // En desarrollo se suele revisar la ficha más de diez segundos antes de actuar.
    if (!process.env.VERCEL) config.idleTimeoutMillis = 60_000
    connection = connect(config)
  } else {
    if (process.env.VERCEL || (mode !== 'local' && mode !== 'test')) throw new Error('Invalid storage mode.')
    if (!process.env.CUPO_DB_PASSWORD) process.loadEnvFile('.env.db')
    connection = connectLocal(mode === 'test' ? 'test' : 'development')
  }
  return connection.db
}

export async function getAgendaService() {
  pending ??= postgresService(getDatabase()).catch(error => {
    pending = undefined
    throw error
  })
  return pending
}
