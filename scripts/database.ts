import { connect, neonConfig } from '../server/db/connection.ts'
import { connectLocal } from '../server/db/local.ts'
import { migrateDatabase } from '../server/db/migrate.ts'
import { seedDemo } from '../server/db/seed.ts'
import { pruneSessions } from '../server/repositories/postgres-agendas.ts'
import { templateId } from '../server/db/rows.ts'
import { sessions } from '../server/db/schema.ts'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { and, lt, ne, sql } from 'drizzle-orm'

const action = process.argv[2]
if (!['migrate', 'seed', 'prune'].includes(action)) throw new Error('Expected migrate, seed or prune.')

const remote = process.argv.includes('--neon')
// Usar solo la rama de pruebas elegida con la CLI, sin heredar variables de producción.
const env = remote ? parseEnv(readFileSync('.env.local', 'utf8')) : null
const branch = remote ? JSON.parse(readFileSync('.neon', 'utf8')).branch : null
const config = env && neonConfig(env.DATABASE_URL_UNPOOLED)
if (
  env &&
  (branch !== env.NEON_BRANCH ||
    !env.NEON_BRANCH?.startsWith('cupo-pr') ||
    !env.NEON_BRANCH_ID ||
    config?.host?.includes('-pooler.'))
) {
  throw new Error('Expected a direct connection to a cupo-pr test branch.')
}
const { db, close } = config ? connect(config) : connectLocal('development')
try {
  if (env) {
    const result = await db.execute(sql`select current_setting('neon.branch_id', true) as id`)
    if (result.rows[0]?.id !== env.NEON_BRANCH_ID) throw new Error('Unexpected Neon branch.')
  }
  if (action === 'migrate') {
    await migrateDatabase(db)
    console.log('Database migrations applied.')
  } else if (action === 'seed') {
    const created = await seedDemo(db)
    console.log(created ? 'Demo data loaded.' : 'Demo template already exists.')
  } else {
    const cutoff = new Date(Date.now() - 30 * 86_400_000)
    if (process.argv.includes('--apply')) {
      console.log('Deleted sessions:', await pruneSessions(db, cutoff))
    } else {
      const count = await db.$count(sessions, and(ne(sessions.id, templateId), lt(sessions.updatedAt, cutoff)))
      console.log('Sessions older than 30 days:', count, '(dry run)')
    }
  }
} finally {
  await close()
}
