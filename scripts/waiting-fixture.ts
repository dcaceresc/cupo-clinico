import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { Database, Transaction } from '../server/db/connection.ts'
import { appointmentRow } from '../server/db/rows.ts'
import { appointments, patients, sessions, waitingList } from '../server/db/schema.ts'
import data from '../src/data/demo.json' with { type: 'json' }
import { initialState } from '../src/lib/agenda.ts'

export async function waitingFixture(db: Database | Transaction, size = 5000) {
  const key = randomUUID()
  const prefix = 'TEST-' + key + '-'
  const { centro_id, especialidad_codigo } = data.lista_espera[0]
  const rows = Array.from({ length: size }, (_, index) => ({
    patientId: prefix + String(index).padStart(4, '0'),
    priority: (['Media', 'Baja', 'Alta'] as const)[index % 3],
    entered: '2026-11-' + String(28 - (index % 28)).padStart(2, '0'),
    centerId: centro_id,
    specialtyCode: especialidad_codigo,
    sessionId: key,
  }))
  await db.transaction(async tx => {
    await tx.insert(sessions).values({ id: key })
    // Mantener cada lote por debajo del límite de parámetros de PostgreSQL.
    for (let i = 0; i < size; i += 5000) {
      const batch = rows.slice(i, i + 5000)
      await tx.insert(patients).values(batch.map(row => ({ id: row.patientId, identifierType: '7' })))
      await tx.insert(waitingList).values(batch)
    }
    await tx.insert(appointments).values(initialState(data).agenda.map(row => appointmentRow(key, row)))
  })
  async function cleanup() {
    await db.delete(sessions).where(eq(sessions.id, key))
    await db.delete(patients).where(sql`${patients.id} like ${prefix + '%'}`)
  }
  return { key, rows, cleanup }
}
