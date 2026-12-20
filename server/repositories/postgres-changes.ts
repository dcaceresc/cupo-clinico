import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { AgendaState, Appointment, Clock, Offer, Recovery, Status } from '../../src/lib/agenda-types.ts'
import type { Transaction } from '../db/connection.ts'

// Cada lote contiene únicamente los efectos de la acción o los vencimientos procesados.
export function changes() {
  return {
    statuses: [] as { id: string; status: Status }[],
    recoveries: [] as { id: string; at: string; status: Recovery['status'] }[],
    answers: [] as (Offer & { id: string })[],
    offers: [] as (Offer & { id: string })[],
    events: [] as AgendaState['events'],
    replacement: undefined as Appointment | undefined,
    clock: undefined as Clock | undefined,
  }
}
export type Changes = ReturnType<typeof changes>

export async function flush(tx: Transaction, key: string, batch: Changes, increment = false) {
  const writes: SQL[] = []
  if (increment) writes.push(sql`revision as (update sessions set version=version+1,updated_at=now() where id=${key})`)
  if (batch.clock) {
    const { at, startedAt, day } = batch.clock
    writes.push(sql`clock as (insert into simulation_clocks(session_id,at,started_at_ms,day)
      values(${key},${at},${startedAt},${day})
      on conflict(session_id) do update set at=excluded.at,started_at_ms=excluded.started_at_ms,day=excluded.day)`)
  }
  if (batch.statuses.length)
    writes.push(sql`states as (update appointments a set status=x.status
    from jsonb_to_recordset(${JSON.stringify(batch.statuses)}::jsonb) x(id text,status appointment_status)
    where a.session_id=${key} and a.id=x.id)`)
  if (batch.recoveries.length)
    writes.push(sql`slots as (
    insert into recoveries(session_id,appointment_id,at,with_seconds,status)
    select ${key},id,at::timestamp,length(at)=19,status from jsonb_to_recordset(${JSON.stringify(batch.recoveries)}::jsonb)
      x(id text,at text,status recovery_status)
    on conflict(session_id,appointment_id) do update set status=excluded.status)`)
  if (batch.answers.length)
    writes.push(sql`answers as (
    update offers o set reply=x.reply,responded_at=x."respondedAt"::timestamp,
      response_with_seconds=length(x."respondedAt")=19,answered_by=x."answeredBy"
    from jsonb_to_recordset(${JSON.stringify(batch.answers)}::jsonb)
      x(id text,paciente_id text,reply offer_reply,"respondedAt" text,"answeredBy" text)
    where o.session_id=${key} and o.appointment_id=x.id and o.patient_id=x.paciente_id and o.reply='pending'
    returning o.appointment_id)`)
  if (batch.offers.length) {
    // Hacer depender la nueva oferta de la respuesta para liberar el índice único de pendientes.
    const answered = batch.answers.length ? sql`join answers on answers.appointment_id=x.id` : sql.empty()
    writes.push(sql`pending as (
      insert into offers(session_id,appointment_id,patient_id,priority,entered,at,with_seconds,actor)
      select ${key},x.id,x.paciente_id,x.priority,x.entered,x.at::timestamp,length(x.at)=19,x.actor
      from jsonb_to_recordset(${JSON.stringify(batch.offers)}::jsonb)
        x(id text,paciente_id text,priority waiting_priority,entered date,at text,actor text) ${answered})`)
  }
  if (batch.replacement) {
    const row = batch.replacement
    writes.push(
      sql`assigned as (insert into appointments(session_id,id,patient_id,professional_id,specialty_code,
      consultation_type,center_id,box,starts_at,duration_minutes,status)
      values(${key},${row.cita_id},${row.paciente_id},${row.profesional_id},${row.especialidad_codigo},
        ${row.tipo_consulta_codigo},${row.centro_id},${row.box},${row.fecha_hora},${row.duracion_min},${row.estado}))`,
      sql`removed as (delete from waiting_list where session_id=${key} and center_id=${row.centro_id}
        and specialty_code=${row.especialidad_codigo} and patient_id=${row.paciente_id})`,
    )
  }
  if (batch.events.length)
    writes.push(sql`history as (
    insert into appointment_events(session_id,appointment_id,at,with_seconds,actor,label,detail)
    select ${key},e->>'appointment',(e->>'at')::timestamp,length(e->>'at')=19,e->>'actor',e->>'label',e->>'detail'
    from jsonb_array_elements(${JSON.stringify(batch.events)}::jsonb) with ordinality t(e,n) order by n)`)
  if (writes.length) await tx.execute(sql`with ${sql.join(writes, sql`, `)} select 1 where false`)
}
