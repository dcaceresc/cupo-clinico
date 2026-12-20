import { DatabaseError } from 'pg'
import { measure } from '../timing.ts'
import type { AgendaMutation, AgendaState } from '../../src/lib/agenda-types.ts'
import { clockSetting } from '../../src/lib/agenda.ts'
import { automaticCloseTime, firstDeadline, needsClockRefresh, simulatedTime } from '../../src/lib/simulation-time.ts'
import type { Database, Transaction } from '../db/connection.ts'
import { templateId } from '../db/rows.ts'
import { lockSession, readActionContext, startSession } from '../repositories/postgres-context.ts'
import { changes, flush } from '../repositories/postgres-changes.ts'
import type { Changes } from '../repositories/postgres-changes.ts'
import { agendaOperations } from './agenda-service.ts'
import type { Failure, Resolution } from './agenda-service.ts'
import { applyAppointment, expire, reassign } from './appointment-actions.ts'

type ActionContext = Awaited<ReturnType<typeof readActionContext>>

class RejectedCreation extends Error {
  failure: Failure
  constructor(failure: Failure) {
    super('Session creation rejected.')
    this.failure = failure
  }
}

function response(
  state: AgendaState,
  version: number,
  serverNow: number,
  context: ActionContext,
  batch: Changes,
  refresh: boolean,
): Resolution {
  const result = { state, version, serverNow }
  const { clock, pending, wasOpen, otherDeadline } = context
  const row = state.agenda[0]
  // Los cierres y las reasignaciones de otras citas requieren una lectura completa del reloj.
  if (!row || pending === null || refresh) return result
  const open = state.recoveries[row.cita_id]?.status === 'open'
  const target = open ? row.fecha_hora : automaticCloseTime(batch.replacement ?? row)
  const clockView = {
    clock: clock ?? null,
    simulatedAt: simulatedTime(clock, serverNow),
    pendingCount: pending + Number(open) - Number(wasOpen),
    nextCloseAt: firstDeadline(otherDeadline, target),
  }
  return { ...result, clockView, newEvents: batch.events.slice().reverse() }
}

async function execute(
  tx: Transaction,
  key: string,
  input: AgendaMutation | undefined,
  create: boolean,
  now: () => number,
): Promise<Resolution | Failure> {
  if (create && !(await startSession(tx, key))) return 'conflict'
  // Una fila recién creada ya está bajo el control exclusivo de esta transacción.
  const session = create ? { version: 0 } : await lockSession(tx, key)
  if (!session) return 'missingSession'
  if (input && session.version !== input.version) return 'conflict'

  const instant = now()
  const context = await readActionContext(tx, key, {
    id: input && input.action !== 'clock' ? input.id : undefined,
    setting: input?.action === 'clock',
  })
  const { clock, deadline, latest, detail } = context
  const closures =
    clock && needsClockRefresh(clock, deadline, simulatedTime(clock, instant))
      ? await expire(tx, key, clock, instant)
      : undefined
  const batch = changes()
  let state: AgendaState = { agenda: [], waiting: [], events: [], recoveries: {}, clock }
  let changed = Boolean(closures?.events.length || closures?.clock)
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
  } else if (input) {
    const result = await applyAppointment(tx, key, input, { detail, closures, clock, instant, batch })
    if (typeof result === 'string') failure = result
    else {
      state = result.state
      checkOffers = result.checkOffers
      changed ||= result.changed
    }
  }

  // Un rechazo en una sesión existente conserva los vencimientos independientes.
  if (changed) {
    await flush(tx, key, batch, true)
    session.version++
    if (checkOffers && batch.replacement) await reassign(tx, key, batch.replacement, batch.answers[0].respondedAt!)
  }
  if (failure) return failure
  return response(
    state,
    session.version,
    now(),
    context,
    batch,
    Boolean(closures || (checkOffers && batch.replacement)),
  )
}

export function postgresAgenda(db: Database, now: () => number = Date.now) {
  return agendaOperations(async (key, input, create = false) => {
    if (key === templateId) return 'conflict'
    try {
      return await measure('transaction', () =>
        db.transaction(async tx => {
          const result = await execute(tx, key, input, create, now)
          // Una creación fallida debe revertir también la copia de la plantilla.
          if (create && typeof result === 'string') throw new RejectedCreation(result)
          return result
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
