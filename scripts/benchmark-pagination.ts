import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { resourceQuery } from '../server/api/resources.ts'
import { connectLocal } from '../server/db/local.ts'
import { migrateDatabase } from '../server/db/migrate.ts'
import { seedDemo } from '../server/db/seed.ts'
import { postgresResource } from '../server/repositories/postgres-resources.ts'
import { waitingFixture } from './waiting-fixture.ts'

const { db, close } = connectLocal('test')
const limit = 7
const rollback = new Error('Discard benchmark fixture')

async function benchmark(size: number) {
  // Revertir la muestra completa evita borrar cada paciente por separado al finalizar.
  await db
    .transaction(async tx => {
      const { key } = await waitingFixture(tx, size)
      await tx.execute(sql`analyze waiting_list`)
      async function read(page: number, cursor?: string) {
        const params = new URLSearchParams({ workspace: key, page: String(page), limit: String(limit) })
        if (cursor) params.set('cursor', cursor)
        const q = resourceQuery('waiting', params)
        assert.ok(q)
        const result = await postgresResource(tx, key, q, 0)
        assert.ok(result && result !== 'expired' && typeof result.data === 'object' && 'items' in result.data)
        assert.equal(result.data.pagination.total, size)
        assert.equal(result.data.pagination.page, page)
        return {
          items: result.data.items,
          next:
            'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
              ? result.meta.nextCursor
              : undefined,
        }
      }
      for (const page of [1, Math.ceil(size / limit / 2), Math.ceil(size / limit)]) {
        const token = page > 1 ? (await read(page - 1)).next : undefined
        if (page > 1) assert.ok(token)
        const expected = await read(page)
        if (token) assert.deepEqual(await read(page, token), expected)
        const offset: number[] = []
        const cursor: number[] = []
        async function sample(useCursor: boolean) {
          const start = performance.now()
          const result = await read(page, useCursor ? token : undefined)
          const times = useCursor ? cursor : offset
          times.push(performance.now() - start)
          assert.deepEqual(result, expected)
        }
        for (let i = 0; i < 31; i++) {
          if (token && i % 2 === 0) await sample(true)
          await sample(false)
          if (token && i % 2 === 1) await sample(true)
        }
        function stats(values: number[]) {
          values.sort((a, b) => a - b)
          return { p50: values[15], p95: values[29] }
        }
        console.log(JSON.stringify({ size, page, offset: stats(offset), cursor: token ? stats(cursor) : null }))
      }
      throw rollback
    })
    .catch(error => {
      if (error !== rollback) throw error
    })
}
try {
  const result = await db.execute(sql`select current_database() as name`)
  assert.equal(result.rows[0].name, 'cupo_test')
  await migrateDatabase(db)
  await seedDemo(db)
  for (const size of [5000, 50000, 100000]) await benchmark(size)
} finally {
  await close()
}
