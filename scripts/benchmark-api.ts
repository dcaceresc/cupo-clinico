import { measureWrites } from './benchmark-writes.ts'
import assert from 'node:assert/strict'
import { drizzle } from 'drizzle-orm/node-postgres'
import { readResource } from '../server/api/resources.ts'
import { connectLocal } from '../server/db/local.ts'
import { migrateDatabase } from '../server/db/migrate.ts'
import { seedDemo } from '../server/db/seed.ts'
import { postgresService } from '../server/postgres-api.ts'
import { resourceReader } from '../server/services/resource-service.ts'
import type { Resource } from '../src/lib/agenda-query.ts'
import { waitingFixture } from './waiting-fixture.ts'

const connection = connectLocal('test')
let statements = 0
let returned = 0
connection.db.$client.on('connect', client => client.connection.on('dataRow', () => returned++))
const db = drizzle(connection.db.$client, {
  logger: {
    logQuery() {
      statements++
    },
  },
})

async function benchmark(key: string) {
  const service = await postgresService(db)
  const read = resourceReader({ database: () => db, service: async () => service, now: Date.now })
  async function get(resource: Resource, params = '') {
    const request = new Request('http://localhost/api/v1/' + resource + '?workspace=' + key + params)
    const response = await readResource(request, key, resource, undefined, read)
    assert.equal(response.status, 200)
    return response.text()
  }

  const agenda = (day: string) => get('appointments', '&group=scheduled&page=1&limit=7&desde=' + day + '&hasta=' + day)

  async function measure(label: string, run: () => Promise<string[]>) {
    const sample = await run()
    const bytes = sample.reduce((sum, body) => sum + Buffer.byteLength(body), 0)
    const times = []
    statements = 0
    for (let i = 0; i < 31; i++) {
      const start = performance.now()
      await run()
      times.push(performance.now() - start)
    }
    // Una sola sentencia por recurso cuando no hay vencimientos pendientes.
    assert.equal(statements, times.length * sample.length, label)
    times.sort((a, b) => a - b)
    console.log(label, { bytes, statements: statements / times.length, p50: times[15], p95: times[29] })
    return sample
  }

  const opening = await measure('Opening', async () => {
    const [session, clock] = await Promise.all([get('session'), get('clock')])
    return [
      session,
      clock,
      ...(await Promise.all([
        agenda('2026-12-16'),
        get('specialties', '&limit=100'),
        get('professionals', '&limit=100'),
        get('boxes', '&limit=100'),
      ])),
    ]
  })
  console.log('Initial appointment bytes', Buffer.byteLength(opening[2]))
  assert.ok(Buffer.byteLength(opening.join('')) < 10000)
  assert.ok(opening.every(body => !body.includes('TEST-' + key)))
  const [appointments] = await measure('Agenda', async () => [await agenda('2026-12-17')])
  const [waiting] = await measure('Waiting list', async () => [await get('waiting', '&page=1&limit=7')])
  for (const body of [appointments, waiting]) {
    const { items, pagination } = JSON.parse(body).data
    assert.equal(items.length, 7)
    assert.equal(pagination.limit, 7)
  }
  assert.equal(JSON.parse(waiting).data.pagination.total, 5000)
}

try {
  const { rows } = await db.$client.query('select current_database() as name, version() as version')
  assert.equal(rows[0].name, 'cupo_test')
  console.log(rows[0].version)
  await migrateDatabase(db)
  await seedDemo(db)
  await measureWrites(db, () => ({ statements, rows: returned }))
  const { key, cleanup } = await waitingFixture(db)
  try {
    await benchmark(key)
  } finally {
    await cleanup()
  }
} finally {
  await connection.close()
}
