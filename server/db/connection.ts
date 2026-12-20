import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool, type PoolConfig } from 'pg'

export function connect(config: PoolConfig) {
  const pool = new Pool({ max: 4, idleTimeoutMillis: 10_000, allowExitOnIdle: true, ...config })
  pool.on('error', () => console.error('Idle PostgreSQL connection lost.'))
  return { db: drizzle(pool), close: () => pool.end() }
}

export type Database = ReturnType<typeof connect>['db']
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

export function neonConfig(value: string | undefined): PoolConfig {
  if (!value || !URL.canParse(value)) throw new Error('Missing or invalid Neon URL.')
  const url = new URL(value)
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname.endsWith('.neon.tech') ||
    !url.username ||
    !url.password ||
    url.pathname.length < 2
  )
    throw new Error('Invalid Neon connection.')
  // No propagar parámetros de conexión que puedan sustituir el host o la validación TLS.
  return {
    host: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    ssl: { rejectUnauthorized: true },
    enableChannelBinding: true,
    connectionTimeoutMillis: 15_000,
  }
}
