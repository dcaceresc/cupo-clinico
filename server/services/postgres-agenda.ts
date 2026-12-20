import { measure } from '../timing.ts'
import { DatabaseError } from 'pg'
import type { AgendaMutation, AgendaState, Clock } from '../../src/lib/agenda-types.ts'
import {
  automaticCloseTime,
  canRecover,
  clockSetting,
  closeAppointment,
  discardOffer,
  processMutation,
  simulatedTime,
} from '../../src/lib/agenda.ts'
import type { Database, Transaction } from '../db/connection.ts'
import { templateId } from '../db/rows.ts'
import {
  appointmentContext,
  availability,
  dueContexts,
  firstDeadline,
  incompatibleContexts,
  lockSession,
  nextCandidate,
  nextCandidates,
  previousOffer,
  readActionContext,
  startSession,
} from '../repositories/postgres-context.ts'
import type { Context } from '../repositories/postgres-context.ts'
import { changes, flush } from '../repositories/postgres-changes.ts'
import type { Changes } from '../repositories/postgres-changes.ts'
import { agendaOperations } from './agenda-service.ts'
import type { Failure } from './agenda-service.ts'

type Command = Exclude<AgendaMutation, { action: 'clock' }>

// Conservar las referencias de la oferta y el estado anterior solo para esta cita.
// El dominio recibe los mismos datos que en la demo, acotados a la operación.
function scope(context: Context, clock?: Clock) {
  const { appointment: row, recovery, parent, latest } = context
  const id = row.cita_id
  const status = row.estado
  const prior = recovery?.status
  const pending = recovery?.offers.at(-1)
  const state: AgendaState = { agenda: [row], waiting: [], recoveries: {}, events: latest ? [latest] : [], clock }
  if (recovery) state.recoveries[id] = recovery
  if (parent) state.recoveries[id.slice(0, -2)] = parent
  function collect(batch: Changes) {
    if (status !== row.estado) batch.statuses.push({ id, status: row.estado })
    const current = state.recoveries[id]
    if (current && current.status !== prior) batch.recoveries.push({ id, status: current.status, at: current.at })
    if (pending && pending.reply !== 'pending') batch.answers.push({ id, ...pending })
    const next = current?.offers.at(-1)
    if (next && next !== pending) batch.offers.push({ id, ...next })
    if (state.agenda[1]) batch.replacement = state.agenda[1]
    batch.events.push(...state.events.filter(item => item !== latest).reverse())
  }
  return { state, collect, pending }
}

async function expire(tx: Transaction, key: string, clock: Clock, instant: number) {
  const at = simulatedTime(clock, instant).slice(0, 16)
  const batch = changes()
  const due = await dueContexts(tx, key, at)
  const candidates = await nextCandidates(
    tx,
    key,
    due.filter(row => row.recovery?.status === 'open').map(row => row.appointment.cita_id),
  )
  for (const context of due) {
    const { state, collect, pending } = scope(context)
    // El historial distingue un cupo vencido de uno sin candidatos disponibles.
    if (pending) {
      const next = candidates.get(context.appointment.cita_id)
      if (next) state.waiting.push(next)
    }
    closeAppointment(state, context.appointment, at)
    collect(batch)
  }
  const day = at.slice(0, 10)
  if (clock.day !== day) {
    clock.day = day
    batch.clock = clock
  }
  await flush(tx, key, batch)
  return batch
}

async function apply(
  tx: Transaction,
  key: string,
  input: Command,
  context: Context | null,
  clock: Clock | undefined,
  instant: number,
  batch: Changes,
) {
  if (!context) return 'missingAppointment' as const
  const { state, collect, pending } = scope(context, clock)
  const row = context.appointment
  const at = simulatedTime(clock, instant)
  if (input.action === 'reply' && pending?.paciente_id !== input.patient) {
    return (await previousOffer(tx, key, input.id, input.patient)) ? ('conflict' as const) : ('missingOffer' as const)
  }
  const accepting = input.action === 'reply' && input.reply === 'accepted'
  const retry = input.action === 'offer' && !pending && context.recovery?.status === 'exhausted'
  let checkOffers = false
  if (accepting || retry) {
    const { occupied, eligible, otherOffers } = await availability(tx, key, row, accepting ? input.patient : undefined)
    checkOffers = otherOffers
    if (occupied) return 'rejected' as const
    if (eligible) state.waiting.push(eligible)
  }
  const cancel = input.action === 'transition' && input.status === 'cancelada' && canRecover(row, at)
  if (cancel || retry || (input.action === 'reply' && !state.waiting.length)) {
    const next = await nextCandidate(tx, key, row)
    if (next) state.waiting.push(next)
  }
  const result: { accepted: boolean; changed: boolean; error?: Failure } = processMutation(state, input, instant)
  if (!result.accepted) return result.error ?? ('rejected' as const)
  collect(batch)
  return { state, changed: result.changed, checkOffers }
}

async function reassign(tx: Transaction, key: string, replacement: NonNullable<Changes['replacement']>, at: string) {
  const contexts = await incompatibleContexts(tx, key, replacement, replacement.paciente_id)
  // El orden de agenda importa. Cada nueva reserva limita la siguiente selección.
  for (const context of contexts) {
    const { state, pending, collect } = scope(context)
    if (!pending || !context.recovery) continue
    const next = await nextCandidate(tx, key, context.appointment)
    if (next) state.waiting.push(next)
    discardOffer(state, context.appointment, context.recovery, pending.at > at ? pending.at : at)
    const batch = changes()
    collect(batch)
    await flush(tx, key, batch)
  }
}

class RejectedCreation extends Error {
  failure: Failure
  constructor(failure: Failure) {
    super('Session creation rejected.')
    this.failure = failure
  }
}

export function postgresAgenda(db: Database, now: () => number) {
  return agendaOperations(async (key, input, create = false) => {
    if (key === templateId) return 'conflict'
    try {
      return await measure('transaction', () =>
        db.transaction(async tx => {
          if (create && !(await startSession(tx, key))) return 'conflict' as const
          // Una fila recién insertada ya pertenece exclusivamente a esta transacción.
          const session = create ? { version: 0 } : await lockSession(tx, key)
          if (!session) return 'missingSession' as const
          if (input && session.version !== input.version) {
            if (create) throw new RejectedCreation('conflict')
            return 'conflict' as const
          }
          const instant = now()
          const { clock, latest, deadline, otherDeadline, wasOpen, pending, detail } = await readActionContext(
            tx,
            key,
            {
              id: input && input.action !== 'clock' ? input.id : undefined,
              setting: input?.action === 'clock',
              includePending: Boolean(input && input.action !== 'clock'),
            },
          )
          const current = simulatedTime(clock, instant)
          const closures =
            clock && (clock.day !== current.slice(0, 10) || (deadline && deadline <= current))
              ? await expire(tx, key, clock, instant)
              : undefined
          let changed = Boolean(closures?.events.length || closures?.clock)
          let state: AgendaState = { agenda: [], waiting: [], events: [], recoveries: {}, clock }
          const batch = changes()
          let failure: Failure | undefined
          let checkOffers = false
          if (input?.action === 'clock') {
            const setting = clockSetting(clock, input.at, instant, latest)
            if (!setting) failure = 'rejected'
            else {
              if (setting !== clock) await expire(tx, key, setting, instant)
              state.clock = setting
              changed = true
            }
          } else if (
            input?.action === 'reply' &&
            closures?.answers.some(answer => answer.id === input.id && answer.paciente_id === input.patient)
          ) {
            // La oferta estaba vigente al comenzar la petición, pero venció antes de la respuesta.
            failure = 'rejected'
          } else if (input) {
            // Si un cierre modificó la cita, la lectura inicial ya no describe su estado.
            const context = closures?.events.some(event => event.appointment === input.id)
              ? await appointmentContext(tx, key, input.id)
              : detail
            const result = await apply(tx, key, input, context, clock, instant, batch)
            if (typeof result === 'string') failure = result
            else {
              state = result.state
              checkOffers = result.checkOffers
              changed ||= result.changed
            }
          }
          if (create && failure) throw new RejectedCreation(failure)
          // Un rechazo no revierte los vencimientos independientes de la acción.
          if (changed) {
            await flush(tx, key, batch, true)
            session.version++
            if (checkOffers && batch.replacement)
              await reassign(tx, key, batch.replacement, batch.answers[0].respondedAt!)
          }
          if (failure) return failure
          const serverNow = now()
          // Los cierres y las reasignaciones de otras citas requieren una lectura completa del reloj.
          const row = state.agenda[0]
          if (!row || pending === null || closures || (checkOffers && batch.replacement))
            return { state, version: session.version, serverNow }
          const open = state.recoveries[row.cita_id]?.status === 'open'
          const target = open ? row.fecha_hora : automaticCloseTime(batch.replacement ?? row)
          const clockView = {
            clock: clock ?? null,
            simulatedAt: simulatedTime(clock, serverNow),
            pendingCount: pending + Number(open) - Number(wasOpen),
            nextCloseAt: firstDeadline(otherDeadline, target),
          }
          return { state, version: session.version, serverNow, clockView, newEvents: batch.events.slice().reverse() }
        }),
      )
    } catch (error) {
      if (error instanceof RejectedCreation) return error.failure
      if (
        error instanceof Error &&
        error.cause instanceof DatabaseError &&
        error.cause.code === '23P01' &&
        error.cause.constraint === 'appointments_room_overlap'
      )
        return 'conflict'
      throw error
    }
  })
}
