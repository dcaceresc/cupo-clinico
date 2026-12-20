import { and, eq, inArray, lt, ne, sql } from 'drizzle-orm'
import { DatabaseError } from 'pg'
import type { AgendaState, Status, WaitingEntry } from '../../src/lib/agenda-types.ts'
import type { Database, Transaction } from '../db/connection.ts'
import { appointmentRow, templateId, waitingRow } from '../db/rows.ts'
import {
  appointmentEvents,
  appointments,
  offers,
  recoveries,
  sessions,
  simulationClocks,
  waitingList,
} from '../db/schema.ts'
import type { AgendaRepository } from './agenda-repository.ts'
import { readSession } from './postgres-read.ts'

const queueKey = (row: WaitingEntry) => JSON.stringify([row.centro_id, row.especialidad_codigo, row.paciente_id])

async function saveSchedule(tx: Transaction, key: string, state: AgendaState, previous?: AgendaState) {
  const prior = new Map(previous?.agenda.map(row => [row.cita_id, row.estado]))
  const added = []
  const updates = new Map<Status, string[]>()
  for (const row of state.agenda) {
    const status = prior.get(row.cita_id)
    if (!status) added.push(appointmentRow(key, row))
    else if (status !== row.estado) {
      const ids = updates.get(row.estado) ?? []
      ids.push(row.cita_id)
      updates.set(row.estado, ids)
    }
  }
  // Liberar el horario antes de insertar la cita de reemplazo.
  for (const [status, ids] of updates) {
    await tx
      .update(appointments)
      .set({ status })
      .where(and(eq(appointments.sessionId, key), inArray(appointments.id, ids)))
  }
  if (added.length) await tx.insert(appointments).values(added)

  const waiting = new Map(previous?.waiting.map(row => [queueKey(row), row]))
  const entries = state.waiting.filter(row => !waiting.delete(queueKey(row)))
  if (entries.length) await tx.insert(waitingList).values(entries.map(row => waitingRow(key, row)))
  for (const row of waiting.values()) {
    await tx
      .delete(waitingList)
      .where(
        and(
          eq(waitingList.sessionId, key),
          eq(waitingList.centerId, row.centro_id),
          eq(waitingList.specialtyCode, row.especialidad_codigo),
          eq(waitingList.patientId, row.paciente_id),
        ),
      )
  }
}

async function saveHistory(tx: Transaction, sessionId: string, state: AgendaState, previous?: AgendaState) {
  for (const [appointmentId, recovery] of Object.entries(state.recoveries)) {
    const prior = previous?.recoveries[appointmentId]
    const { status, at } = recovery
    if (!prior) {
      await tx.insert(recoveries).values({ sessionId, appointmentId, at, withSeconds: at.length === 19, status })
    } else if (prior.status !== status) {
      await tx
        .update(recoveries)
        .set({ status })
        .where(and(eq(recoveries.sessionId, sessionId), eq(recoveries.appointmentId, appointmentId)))
    }
    // Solo puede cambiar la última oferta pendiente. Se conserva su identificador original.
    const count = prior?.offers.length ?? 0
    const answered = recovery.offers[count - 1]
    if (prior?.offers.at(-1)?.reply === 'pending' && answered.reply !== 'pending') {
      await tx
        .update(offers)
        .set({
          reply: answered.reply,
          respondedAt: answered.respondedAt,
          answeredBy: answered.answeredBy,
          responseWithSeconds: answered.respondedAt?.length === 19,
        })
        .where(
          and(eq(offers.sessionId, sessionId), eq(offers.appointmentId, appointmentId), eq(offers.reply, 'pending')),
        )
    }
    const added = recovery.offers.slice(count)
    if (added.length)
      await tx.insert(offers).values(
        added.map(offer => ({
          sessionId,
          appointmentId,
          patientId: offer.paciente_id,
          priority: offer.priority,
          entered: offer.entered,
          at: offer.at,
          withSeconds: offer.at.length === 19,
          actor: offer.actor,
          reply: offer.reply,
          respondedAt: offer.respondedAt,
          responseWithSeconds: offer.respondedAt?.length === 19,
          answeredBy: offer.answeredBy,
        })),
      )
  }

  const added = state.events.slice(0, state.events.length - (previous?.events.length ?? 0)).reverse()
  if (added.length)
    await tx.insert(appointmentEvents).values(
      added.map(event => ({
        sessionId,
        appointmentId: event.appointment,
        at: event.at,
        withSeconds: event.at.length === 19,
        actor: event.actor,
        label: event.label,
        detail: event.detail,
      })),
    )
}

export function postgresAgendas(db: Database): AgendaRepository {
  return {
    async read(key) {
      const record = await readSession(db, key)
      return record && { revision: String(record.version), load: () => record }
    },
    async save(key, revision, record, previous) {
      if (key === templateId) throw new Error('The template is read-only.')
      if (revision !== null && !previous) throw new Error('Missing prior session state.')
      try {
        return await db.transaction(async tx => {
          const { state, version } = record
          // La versión se reserva antes de modificar cualquier tabla de la sesión.
          const changed =
            revision === null
              ? await tx.insert(sessions).values({ id: key, version }).onConflictDoNothing().returning()
              : await tx
                  .update(sessions)
                  .set({ version, updatedAt: sql`now()` })
                  .where(and(eq(sessions.id, key), eq(sessions.version, Number(revision))))
                  .returning()
          if (!changed.length) return false

          if (state.clock) {
            const clock = { ...state.clock, day: state.clock.day ?? state.clock.at.slice(0, 10) }
            await tx
              .insert(simulationClocks)
              .values({ sessionId: key, ...clock })
              .onConflictDoUpdate({ target: simulationClocks.sessionId, set: clock })
          }
          await saveSchedule(tx, key, state, previous)
          await saveHistory(tx, key, state, previous)
          return true
        })
      } catch (error) {
        if (
          error instanceof Error &&
          error.cause instanceof DatabaseError &&
          error.cause.code === '23P01' &&
          error.cause.constraint === 'appointments_room_overlap'
        )
          return false
        throw error
      }
    },
  }
}

export async function pruneSessions(db: Database, before: Date) {
  const result = await db.delete(sessions).where(and(ne(sessions.id, templateId), lt(sessions.updatedAt, before)))
  return result.rowCount
}
