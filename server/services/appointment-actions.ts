import type { AgendaMutation, AgendaState, Clock } from '../../src/lib/agenda-types.ts'
import { canRecover, closeAppointment, discardOffer, processMutation, simulatedTime } from '../../src/lib/agenda.ts'
import type { Transaction } from '../db/connection.ts'
import {
  appointmentContext,
  availability,
  dueContexts,
  incompatibleContexts,
  nextCandidate,
  nextCandidates,
  previousOffer,
} from '../repositories/postgres-context.ts'
import type { Context } from '../repositories/postgres-context.ts'
import { changes, flush } from '../repositories/postgres-changes.ts'
import type { Changes } from '../repositories/postgres-changes.ts'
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

export async function expire(tx: Transaction, key: string, clock: Clock, instant: number) {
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

export async function applyAppointment(
  tx: Transaction,
  key: string,
  input: Command,
  action: { detail: Context | null; closures?: Changes; clock?: Clock; instant: number; batch: Changes },
) {
  const { detail, closures, clock, instant, batch } = action
  // Una oferta que venció en esta misma petición ya no admite respuesta.
  if (
    input.action === 'reply' &&
    closures?.answers.some(answer => answer.id === input.id && answer.paciente_id === input.patient)
  )
    return 'rejected' as const
  const context = closures?.events.some(event => event.appointment === input.id)
    ? await appointmentContext(tx, key, input.id)
    : detail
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

export async function reassign(
  tx: Transaction,
  key: string,
  replacement: NonNullable<Changes['replacement']>,
  at: string,
) {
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
