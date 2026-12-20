import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { Database } from '../server/db/connection.ts'
import { appointmentRow } from '../server/db/rows.ts'
import { appointments, patients, sessions, waitingList } from '../server/db/schema.ts'
import data from '../src/data/demo.json' with { type: 'json' }
import { initialState } from '../src/lib/agenda.ts'

export async function waitingFixture(db: Database) {
  const key = randomUUID()
  const prefix = 'TEST-' + key + '-'
  const { centro_id, especialidad_codigo } = data.lista_espera[0]
  const rows = Array.from({ length: 5000 }, (_, index) => ({
    patientId: prefix + String(index).padStart(4, '0'),
    priority: (['Media', 'Baja', 'Alta'] as const)[index % 3],
    entered: '2026-11-' + String(28 - (index % 28)).padStart(2, '0'),
    centerId: centro_id,
    specialtyCode: especialidad_codigo,
    sessionId: key,
  }))
  await db.transaction(async tx => {
    await tx.insert(sessions).values({ id: key })
    await tx.insert(patients).values(rows.map(row => ({ id: row.patientId, identifierType: '7' })))
    await tx.insert(appointments).values(initialState(data).agenda.map(row => appointmentRow(key, row)))
    await tx.insert(waitingList).values(rows)
  })
  async function cleanup() {
    await db.delete(sessions).where(eq(sessions.id, key))
    await db.delete(patients).where(sql`${patients.id} like ${prefix + '%'}`)
  }
  return { key, rows, cleanup }
}
