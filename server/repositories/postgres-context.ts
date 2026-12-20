import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { AgendaState, Appointment, Clock, Recovery, WaitingEntry } from '../../src/lib/agenda-types.ts'
import type { Transaction } from '../db/connection.ts'
import { automaticCloseTime } from '../../src/lib/simulation-time.ts'
import { templateId } from '../db/rows.ts'
import { eligibleCandidates, nextDeadline } from './postgres-resources.ts'

export async function startSession(tx: Transaction, key: string) {
  // La copia depende del UUID reservado. Un conflicto deja ambas tablas intactas.
  const [result] = (
    await tx.execute<{ created: boolean; copied: boolean }>(sql`
    with created as (
      insert into sessions(id) values (${key}) on conflict do nothing returning id
    ), queue as (
      insert into waiting_list(session_id,patient_id,center_id,specialty_code,priority,entered)
      select created.id,patient_id,center_id,specialty_code,priority,entered
      from created cross join waiting_list where session_id=${templateId} order by position
    ), schedule as (
      insert into appointments(session_id,id,patient_id,professional_id,specialty_code,consultation_type,
        center_id,box,starts_at,duration_minutes,status)
      select created.id,a.id,patient_id,professional_id,specialty_code,consultation_type,
        center_id,box,starts_at,duration_minutes,status from created cross join appointments a
      where session_id=${templateId} order by position returning 1
    ) select exists(select from created) as created, exists(select from schedule) as copied`)
  ).rows
  if (!result.created) return false
  if (!result.copied) throw new Error('Missing demo template.')
  return true
}

export async function lockSession(tx: Transaction, key: string) {
  // Leer el reloj en una sentencia posterior al bloqueo para ver la última escritura confirmada.
  const [session] = (
    await tx.execute<{ version: number }>(sql`select version from sessions where id=${key} for update`)
  ).rows
  return session
}

export async function readActionContext(
  tx: Transaction,
  key: string,
  options: { id?: string; setting: boolean; includePending: boolean },
) {
  const { id, setting, includePending } = options
  const detail = id
    ? sql`(select row_to_json(target) from (${contextQuery(key, sql`a.id=${id}`, true)}) target)`
    : sql`null`
  // El cierre de la cita afectada se calcula antes y después del cambio con la misma regla.
  const otherDeadlines = id ? sql`${nextDeadline} and a.id <> ${id}` : nextDeadline
  const [row] = (
    await tx.execute<{
      detail: Context | null
      at: string | null
      started: string
      day: string
      deadline: string | null
      latest: string | null
      pending: number | null
    }>(sql`
    select ${detail} as detail,to_char(c.at,'YYYY-MM-DD HH24:MI') as at,c.started_at_ms as started,c.day::text,
    case when c.at is not null or ${includePending} then (${otherDeadlines}) end as deadline,
    case when ${includePending} then (select count(*)::int from recoveries where session_id=s.id and status='open') end as pending,
    ${setting ? sql`(select to_char(max(at),'YYYY-MM-DD HH24:MI') from appointment_events where session_id=${key})` : sql`null`} as latest
    from sessions s left join simulation_clocks c on c.session_id=s.id where s.id=${key}`)
  ).rows
  const clock: Clock | undefined = row.at ? { at: row.at, startedAt: Number(row.started), day: row.day } : undefined
  const target = row.detail
  const wasOpen = target?.recovery?.status === 'open'
  const deadline = target
    ? firstDeadline(row.deadline, wasOpen ? target.appointment.fecha_hora : automaticCloseTime(target.appointment))
    : row.deadline
  return {
    detail: target,
    clock,
    pending: row.pending,
    deadline,
    otherDeadline: row.deadline,
    wasOpen,
    latest: row.latest ?? undefined,
  }
}

export function firstDeadline(other: string | null, target: string | null) {
  return target && (!other || target < other) ? target : other
}

const time = (at: SQL, seconds: SQL) =>
  sql`to_char(${at},case when ${seconds} then 'YYYY-MM-DD HH24:MI:SS' else 'YYYY-MM-DD HH24:MI' end)`
export type Context = {
  appointment: Appointment
  recovery: Recovery | null
  latest: AgendaState['events'][number] | null
  parent: Recovery | null
}
const offerFields = sql`json_build_object('paciente_id',o.patient_id,'priority',o.priority,'entered',o.entered::text,
  'at',${time(sql`o.at`, sql`o.with_seconds`)},'actor',o.actor,'reply',o.reply)`

// Solo la acción manual necesita consultar el último evento y la aceptación del reemplazo.
function contextQuery(key: string, filter: SQL, manual = false) {
  const history = manual
    ? sql`
    (select json_build_object('appointment',e.appointment_id,'at',${time(sql`e.at`, sql`e.with_seconds`)},
      'label',e.label,'detail',e.detail,'actor',e.actor)
      from appointment_events e where e.session_id=a.session_id and e.appointment_id=a.id
      order by e.at desc,e.with_seconds desc,e.id desc limit 1) as latest,
    case when right(a.id,2)='-R' then (
      select json_build_object('status',r.status,'at',${time(sql`r.at`, sql`r.with_seconds`)},
        'offers',json_build_array(jsonb_set(${offerFields}::jsonb,'{respondedAt}',to_jsonb(${time(sql`o.responded_at`, sql`o.response_with_seconds`)}))))
      from recoveries r join offers o using(session_id,appointment_id)
      where r.session_id=a.session_id and r.appointment_id=left(a.id,-2) and o.reply='accepted'
      order by o.id desc limit 1) end as parent`
    : sql`null as latest,null as parent`
  return sql`select ${history},
    json_build_object('cita_id',a.id,'fecha_hora',to_char(a.starts_at,'YYYY-MM-DD HH24:MI'),
      'duracion_min',a.duration_minutes,'profesional_id',a.professional_id,'box',a.box,
      'especialidad',s.name,'especialidad_codigo',a.specialty_code,'tipo_consulta_codigo',a.consultation_type,
      'paciente_id',a.patient_id,'tipo_identificador',p.identifier_type,'estado',a.status,'centro_id',a.center_id) as appointment,
    case when r.status is not null then json_build_object('status',r.status,'at',${time(sql`r.at`, sql`r.with_seconds`)},
      'offers',case when o.id is null then '[]'::json else json_build_array(${offerFields}) end) end as recovery
    from appointments a join patients p on p.id=a.patient_id join specialties s on s.code=a.specialty_code
    left join recoveries r on r.session_id=a.session_id and r.appointment_id=a.id
    left join offers o on o.session_id=a.session_id and o.appointment_id=a.id and o.reply='pending'
    where a.session_id=${key} and (${filter}) order by a.position`
}

async function readContexts(tx: Transaction, key: string, filter: SQL, manual = false) {
  return (await tx.execute<Context>(contextQuery(key, filter, manual))).rows
}

export async function appointmentContext(tx: Transaction, key: string, id: string) {
  const [row] = await readContexts(tx, key, sql`a.id=${id}`, true)
  return row
}

export function dueContexts(tx: Transaction, key: string, at: string) {
  return readContexts(
    tx,
    key,
    sql`a.starts_at <= ${at}::timestamp and (r.status='open' or
    (a.status in ('agendada','confirmada') and a.starts_at+make_interval(mins=>a.duration_minutes)<=${at}::timestamp))`,
  )
}

function overlaps(row: Appointment) {
  return sql`a.starts_at < ${row.fecha_hora}::timestamp+make_interval(mins=>${row.duracion_min})
    and a.starts_at+make_interval(mins=>a.duration_minutes) > ${row.fecha_hora}::timestamp`
}

export function incompatibleContexts(tx: Transaction, key: string, row: Appointment, patient: string) {
  return readContexts(
    tx,
    key,
    sql`o.patient_id=${patient} and (
    (a.center_id=${row.centro_id} and a.specialty_code=${row.especialidad_codigo}) or (${overlaps(row)}))`,
  )
}

export async function previousOffer(tx: Transaction, key: string, id: string, patient: string) {
  return Boolean(
    (
      await tx.execute(sql`select 1 from offers where session_id=${key} and appointment_id=${id}
    and patient_id=${patient} limit 1`)
    ).rowCount,
  )
}

export async function availability(tx: Transaction, key: string, row: Appointment, patient?: string) {
  const otherOffers = patient
    ? sql`exists(select 1 from offers where session_id=${key}
    and patient_id=${patient} and appointment_id<>${row.cita_id} and reply='pending')`
    : sql`false`
  const [result] = (
    await tx.execute<{
      occupied: boolean
      eligible: WaitingEntry | null
      otherOffers: boolean
    }>(sql`select ${otherOffers} as "otherOffers",
    exists(select 1 from appointments a where a.session_id=${key} and a.id<>${row.cita_id}
      and a.center_id=${row.centro_id} and a.box=${row.box} and a.status not in ('cancelada','no_asistio')
      and ${overlaps(row)}) as occupied,
    ${
      patient
        ? sql`(select json_build_object('paciente_id',w.patient_id,'tipo_identificador',p.identifier_type,
      'centro_id',w.center_id,'especialidad',${row.especialidad}::text,'especialidad_codigo',w.specialty_code,
      'prioridad',w.priority,'fecha_ingreso',w.entered::text)
      from waiting_list w join patients p on p.id=w.patient_id where w.session_id=${key} and w.center_id=${row.centro_id}
      and w.specialty_code=${row.especialidad_codigo} and w.patient_id=${patient}
      and not exists(select 1 from appointments a where a.session_id=w.session_id and a.patient_id=w.patient_id
        and a.status not in ('cancelada','no_asistio') and ${overlaps(row)}))`
        : sql`null`
    } as eligible`)
  ).rows
  return result
}

// Un único viaje para los cupos vencidos, con un máximo de un candidato por cupo.
export async function nextCandidates(tx: Transaction, key: string, ids: string[]) {
  if (!ids.length) return new Map<string, WaitingEntry>()
  const eligible = eligibleCandidates(
    {
      center_id: sql`slot.center_id`,
      specialty_code: sql`slot.specialty_code`,
      starts_at: sql`slot.starts_at`,
      duration_minutes: sql`slot.duration_minutes`,
    },
    sql`slot.id`,
  )
  const { rows } = await tx.execute<WaitingEntry & { id: string }>(sql`
    select slot.id,c.patient_id as paciente_id,p.identifier_type as tipo_identificador,c.center_id as centro_id,
      s.name as especialidad,c.specialty_code as especialidad_codigo,c.priority as prioridad,c.entered::text as fecha_ingreso
    from appointments slot cross join lateral (
      select w.* from waiting_list w where w.session_id=slot.session_id ${eligible}
      order by w.priority,w.entered,w.patient_id limit 1
    ) c join patients p on p.id=c.patient_id join specialties s on s.code=c.specialty_code
    where slot.session_id=${key} and slot.id=any(${sql.param(ids)}::text[])`)
  return new Map(rows.map(({ id, ...candidate }) => [id, candidate]))
}

export async function nextCandidate(tx: Transaction, key: string, row: Appointment) {
  return (await nextCandidates(tx, key, [row.cita_id])).get(row.cita_id)
}
