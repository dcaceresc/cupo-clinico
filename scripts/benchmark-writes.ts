import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import type { Database } from '../server/db/connection.ts'
import { postgresAgenda } from '../server/services/postgres-agenda.ts'
import { waitingFixture } from './waiting-fixture.ts'

export async function measureWrites(db: Database, counts: () => { statements: number; rows: number }) {
  const service = postgresAgenda(db, () => 0)
  const id = 'CIT-0054'
  // Línea base de la implementación que reconstruía la sesión completa.
  const baseline = { confirmada: 14, cancelada: 16, rejected: 15, accepted: 17 }
  for (const size of [40, 5000, 50000]) {
    const { key, rows, cleanup } = await waitingFixture(db, size)
    const samples = new Map<keyof typeof baseline, { ms: number; queries: number; rows: number; heap: number }[]>()
    try {
      for (let i = 0; i < 31; i++) {
        let patient = ''
        let version = 0
        for (const action of ['confirmada', 'cancelada', 'rejected', 'accepted'] as const) {
          const before = counts()
          const heap = process.memoryUsage().heapUsed
          const start = performance.now()
          const result = await service.mutate(
            key,
            action === 'rejected' || action === 'accepted'
              ? { action: 'reply', reply: action, patient, id, version }
              : { action: 'transition', status: action, id, version },
          )
          const ms = performance.now() - start
          const delta = process.memoryUsage().heapUsed - heap
          const after = counts()
          assert.ok(typeof result !== 'string' && 'offer' in result)
          assert.equal(result.version, ++version)
          if (action === 'accepted') assert.equal(result.replacement, id + '-R')
          else if (action !== 'confirmada') {
            assert.ok(result.offer)
            patient = result.offer.paciente_id
          }
          const list = samples.get(action) ?? []
          list.push({ ms, queries: after.statements - before.statements, rows: after.rows - before.rows, heap: delta })
          samples.set(action, list)
        }
        // Restaurar únicamente las filas de esta muestra, fuera del intervalo medido.
        const entry = rows.find(r => r.patientId === patient)!
        await db.execute(sql`delete from appointments where session_id=${key} and id=${id + '-R'}`)
        await db.execute(sql`with events as (delete from appointment_events where session_id=${key}),
          recovery as (delete from recoveries where session_id=${key}),
          original as (update appointments set status='agendada' where session_id=${key} and id=${id}),
          reset as (update sessions set version=0 where id=${key})
          insert into waiting_list(session_id,patient_id,center_id,specialty_code,priority,entered)
          values (${key},${patient},${entry.centerId},${entry.specialtyCode},${entry.priority},${entry.entered})`)
      }
      for (const [action, list] of samples) {
        const times = list.map(r => r.ms).sort((a, b) => a - b)
        const queries = Math.max(...list.map(r => r.queries))
        const returned = Math.max(...list.map(r => r.rows))
        assert.ok(queries * 2 <= baseline[action], action)
        assert.ok(queries <= (action === 'confirmada' ? 5 : 6), action)
        assert.ok(returned <= (action === 'confirmada' ? 2 : 3), action)
        console.log(
          JSON.stringify({
            size,
            action,
            queries,
            rows: returned,
            heapDelta: list.map(r => r.heap).sort((a, b) => a - b)[15],
            p50: times[15],
            p95: times[29],
          }),
        )
      }
    } finally {
      await cleanup()
    }
  }
}
