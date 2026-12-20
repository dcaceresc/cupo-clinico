import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { z } from 'zod'

const port = z.string().regex(/^[1-9]\d{0,4}$/).transform(Number).pipe(z.int().max(65535))
const settings = z.object({
  CUPO_DB_PASSWORD: z.string().trim().min(1),
  CUPO_DB_PORT: port.prefault('55432'),
  CUPO_TEST_DB_PORT: port.prefault('55433'),
}).refine(env => env.CUPO_DB_PORT !== env.CUPO_TEST_DB_PORT, {
  path: ['CUPO_TEST_DB_PORT'],
  message: 'Development and test ports must differ.',
})

type Target = 'development' | 'test'

// Fijar host y bases locales para que los scripts nunca usen una URL de producción.
export function localConfig(target: Target, env: NodeJS.ProcessEnv = process.env) {
  const parsed = settings.safeParse(env)
  if (!parsed.success) {
    const fields = parsed.error.issues.map(issue => issue.path.join('.'))
    throw new Error('Invalid local database settings: ' + fields.join(', '))
  }
  const config = parsed.data
  return {
    host: '127.0.0.1',
    user: 'cupo',
    database: target === 'test' ? 'cupo_test' : 'cupo_dev',
    port: target === 'test' ? config.CUPO_TEST_DB_PORT : config.CUPO_DB_PORT,
    password: config.CUPO_DB_PASSWORD,
    connectionTimeoutMillis: 5000,
  }
}

export function connectLocal(target: Target) {
  const pool = new Pool(localConfig(target))
  return { db: drizzle(pool), close: () => pool.end() }
}

export type LocalDatabase = ReturnType<typeof connectLocal>['db']

export function migrateLocal(db: LocalDatabase) {
  return migrate(db, { migrationsFolder: fileURLToPath(new URL('../../drizzle/', import.meta.url)) })
}
