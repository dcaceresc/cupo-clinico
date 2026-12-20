import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Database, Transaction } from '../db/connection.ts'
import type { ResourceQuery } from '../../src/lib/agenda-query.ts'
import { normalizeSearch, pagination, replyLabels } from '../../src/lib/agenda-query.ts'
import { absenceWindowStart, reference, simulatedTime } from '../../src/lib/agenda.ts'
import { templateId } from '../db/rows.ts'

const dateTime = (value: SQL) => sql`to_char(${value}, 'YYYY-MM-DD HH24:MI')`
const precise = (value: SQL, seconds: SQL) =>
  sql`to_char(${value}, case when ${seconds} then 'YYYY-MM-DD HH24:MI:SS' else 'YYYY-MM-DD HH24:MI' end)`

function dates(column: SQL, q: ResourceQuery) {
  return sql`${q.desde ? sql`and ${column} >= ${q.desde}::date` : sql.empty()}
    ${q.hasta ? sql`and ${column} < ${q.hasta}::date + 1` : sql.empty()}`
}

function patient(column: SQL, q: ResourceQuery) {
  return q.patient
    ? sql`and strpos(regexp_replace(upper(${column}), '[-[:space:]]', '', 'g'), ${q.patient}) > 0`
    : sql.empty()
}

function schedule(key: string, q: ResourceQuery) {
  return sql`from appointments a join specialties s on s.code = a.specialty_code
    ${
      q.resource === 'slots'
        ? sql`join offers pending on pending.session_id = a.session_id
      and pending.appointment_id = a.id and pending.reply = 'pending'`
        : sql.empty()
    }
    where a.session_id = ${key} ${dates(sql`a.starts_at`, q)} ${patient(sql`a.patient_id`, q)}
    ${q.center ? sql`and a.center_id = ${q.center}` : sql.empty()}
    ${q.specialty ? sql`and s.name = ${q.specialty}` : sql.empty()}
    ${q.professional ? sql`and a.professional_id = ${q.professional}` : sql.empty()}
    ${q.box ? sql`and a.box = ${q.box}` : sql.empty()}`
}

// Los parámetros del usuario se enlazan como valores. Solo se interpolan fragmentos SQL internos.
async function page(tx: Transaction | Database, q: ResourceQuery, fields: SQL, source: SQL, order: SQL) {
  const query = pageQuery(q, fields, source, order)
  const [row] = (await tx.execute<{ result: PageResult }>(sql`select ${query} as result`)).rows
  return pageResult(row.result, q)
}

const groups = {
  scheduled: sql`a.status = 'agendada'`,
  confirmed: sql`a.status in ('confirmada', 'llego')`,
  history: sql`a.status in ('atendida', 'cancelada', 'no_asistio')`,
}

const attendance = sql`select patient_id, count(*)::int as absences from attendance_history
  where status = 'no_asistio' and day between ${absenceWindowStart()} and ${reference.slice(0, 10)}
  group by patient_id`

const appointmentFields = sql`a.id as cita_id, ${dateTime(sql`a.starts_at`)} as fecha_hora,
  a.duration_minutes as duracion_min, a.professional_id as profesional_id, a.box,
  s.name as especialidad, a.specialty_code as especialidad_codigo, a.consultation_type as tipo_consulta_codigo,
  a.patient_id as paciente_id, (select identifier_type from patients where id = a.patient_id) as tipo_identificador,
  a.status as estado, a.center_id as centro_id,
  exists (select 1 from (${attendance}) h where h.patient_id = a.patient_id and h.absences >= 2) as risk`

type PageResult = {
  items: Record<string, unknown>[]
  total: number
  counts: Record<keyof typeof groups, number> | null
}

// El límite se aplica antes de generar el JSON. Ajustar una página fuera de rango
// al último bloque disponible, incluso si cambió el total durante la navegación.
function pageQuery(q: ResourceQuery, fields: SQL, source: SQL, order: SQL, totals?: SQL) {
  const count = totals ?? sql`select count(*)::int as total, null::json as counts ${source}`
  return sql`(with totals as (${count})
    select json_build_object('total', total, 'counts', counts, 'items', coalesce((
      select json_agg(item) from (
        select ${fields} ${source} order by ${order}
        limit ${q.limit} offset (select least(${q.page - 1}::bigint, greatest(total - 1, 0) / ${q.limit}::int) * ${q.limit} from totals)
      ) item
    ), '[]'::json)) from totals)`
}

function pageProjection(key: string, q: ResourceQuery) {
  switch (q.resource) {
    case 'appointments': {
      const source = schedule(key, q)
      const totals = sql`select ${sql.identifier(q.group)} as total, row_to_json(summary) as counts from (
        select count(*) filter (where ${groups.scheduled})::int as scheduled,
        count(*) filter (where ${groups.confirmed})::int as confirmed,
        count(*) filter (where ${groups.history})::int as history ${source}
      ) summary`
      const order = q.group === 'history' ? sql`a.starts_at desc, a.id desc` : sql`a.starts_at, a.id`
      return pageQuery(q, appointmentFields, sql`${source} and ${groups[q.group]}`, order, totals)
    }
    case 'slots':
      return pageQuery(
        q,
        sql`a.id as cita_id, ${dateTime(sql`a.starts_at`)} as fecha_hora, s.name as especialidad,
        a.box, a.professional_id as profesional_id, a.duration_minutes as duracion_min, a.center_id as centro_id,
        pending.patient_id as paciente_id, pending.priority`,
        schedule(key, q),
        sql`a.starts_at, a.id`,
      )
    case 'offers': {
      const search = normalizeSearch(q.search ?? '')
      const replies = Object.entries(replyLabels)
        .filter(([, label]) => normalizeSearch(label).includes(search))
        .map(([key]) => key)
      return pageQuery(
        q,
        sql`appointment_id || ':' || patient_id as id, appointment_id as cita_id,
        patient_id as paciente_id, priority, entered::text, ${precise(sql`o.at`, sql`with_seconds`)} as at, actor, reply,
        ${precise(sql`responded_at`, sql`response_with_seconds`)} as "respondedAt", answered_by as "answeredBy"`,
        sql`from offers o where session_id = ${key} ${dates(sql`o.at`, q)} ${patient(sql`patient_id`, q)}
          ${
            search
              ? sql`and (strpos(replace(upper(appointment_id), '-', ''), ${search}) > 0
            or strpos(replace(upper(patient_id), '-', ''), ${search}) > 0
            or reply::text = any(${sql.param(replies)}::text[]))`
              : sql.empty()
          }
          ${q.appointment ? sql`and appointment_id = ${q.appointment}` : sql.empty()}
          ${q.reply ? sql`and reply = ${q.reply}` : sql.empty()}`,
        sql`o.at desc, appointment_id, patient_id`,
      )
    }
    case 'events': {
      const events = pageQuery(
        q,
        sql`appointment_id as appointment, ${precise(sql`at`, sql`with_seconds`)} as at, label, detail, actor`,
        sql`from appointment_events where session_id = ${key} and appointment_id = ${q.id}`,
        sql`id desc`,
      )
      return sql`case when exists(select 1 from appointments where session_id=${key} and id=${q.id}) then ${events} end`
    }
    case 'waiting':
      return waitingQuery(key, q)
    case 'centers':
      return pageQuery(
        q,
        sql`id as centro_id, name as nombre, deis_code as codigo_deis,
        region_code as region_codigo, commune_code as comuna_codigo`,
        sql`from centers`,
        sql`id`,
      )
    case 'boxes':
      return pageQuery(
        q,
        sql`center_id as centro_id, code as box`,
        sql`from boxes ${q.center ? sql`where center_id = ${q.center}` : sql.empty()}`,
        sql`center_id, code`,
      )
    case 'professionals':
      return pageQuery(q, sql`id as profesional_id`, sql`from professionals`, sql`id`)
    case 'specialties':
      return pageQuery(q, sql`code as especialidad_codigo, name as especialidad`, sql`from specialties`, sql`code`)
  }
}

function waitingQuery(key: string, q: ResourceQuery, eligible = sql.empty()) {
  return pageQuery(
    q,
    sql`w.patient_id as paciente_id, p.identifier_type as tipo_identificador,
    w.center_id as centro_id, s.name as especialidad, w.specialty_code as especialidad_codigo,
    w.priority as prioridad, w.entered::text as fecha_ingreso`,
    sql`from waiting_list w join patients p on p.id = w.patient_id join specialties s on s.code = w.specialty_code
    where w.session_id = ${key} ${eligible} ${patient(sql`w.patient_id`, q)}
    ${q.center ? sql`and w.center_id = ${q.center}` : sql.empty()}
    ${q.specialty ? sql`and s.name = ${q.specialty}` : sql.empty()}
    ${q.priority ? sql`and w.priority = ${q.priority}` : sql.empty()}`,
    sql`w.priority, w.entered, w.patient_id, w.center_id, w.specialty_code`,
  )
}

async function candidatePage(tx: Transaction | Database, key: string, q: ResourceQuery) {
  const [slot] = (
    await tx.execute<{ center_id: string; specialty_code: string; starts_at: string; duration_minutes: number }>(
      sql`select a.center_id, a.specialty_code, a.starts_at::text, a.duration_minutes
        from appointments a join recoveries r on r.session_id = a.session_id and r.appointment_id = a.id
        where a.session_id = ${key} and a.id = ${q.id} and r.status = 'open'`,
    )
  ).rows
  if (!slot) return 'missingSlot' as const
  const eligible = eligibleCandidates(slot, q.id)
  const [row] = (await tx.execute<{ result: PageResult }>(sql`select ${waitingQuery(key, q, eligible)} as result`)).rows
  return pageResult(row.result, q)
}

function pageResult({ items, total, counts }: PageResult, q: ResourceQuery) {
  if (q.resource === 'offers') {
    for (const row of items) {
      if (!row.respondedAt) delete row.respondedAt
      if (!row.answeredBy) delete row.answeredBy
    }
  }
  const info = pagination(total, q)
  return { items, pagination: counts ? { ...info, counts } : info }
}

async function project(tx: Transaction | Database, key: string, q: ResourceQuery) {
  switch (q.resource) {
    case 'candidates':
      return candidatePage(tx, key, q)
    case 'metrics':
      return (
        await tx.execute(sql`select count(*) filter (where status <> 'late')::int as released,
        count(*) filter (where status = 'assigned')::int as assigned,
        count(*) filter (where status = 'late')::int as late,
        count(*) filter (where status = 'exhausted')::int as exhausted,
        (select count(*)::int from appointments where session_id = ${templateId} and status = 'cancelada') as previous,
        (select count(*)::int from appointments where session_id = ${key} and status = 'no_asistio') as missed
        from recoveries where session_id = ${key}`)
      ).rows[0]
    case 'reminders':
      return page(
        tx,
        q,
        sql`a.patient_id as paciente_id, ${dateTime(sql`a.starts_at`)} as fecha_hora,
        s.name as especialidad, h.absences`,
        sql`from appointments a join specialties s on s.code = a.specialty_code
          join (${attendance}) h on h.patient_id = a.patient_id
          where a.session_id = ${key} and a.status in ('agendada', 'confirmada') and a.starts_at >= ${reference}
          and h.absences >= 2 ${dates(sql`a.starts_at`, q)} ${patient(sql`a.patient_id`, q)}
          ${q.specialty ? sql`and s.name = ${q.specialty}` : sql.empty()}`,
        sql`h.absences desc, a.starts_at, a.position`,
      )
    default:
      throw new Error('Unexpected resource.')
  }
}

// PostgreSQL mantiene una sola instantánea por sentencia. Reservar la transacción
// de lectura repetible para los recursos que aún necesitan varias consultas.
export async function postgresResource(db: Database, workspace: string | null, q: ResourceQuery, now: number) {
  const key = workspace ?? templateId
  const projection = pageProjection(key, q)
  const appointment =
    q.resource === 'appointment'
      ? sql`(select row_to_json(detail) from (select ${appointmentFields} ${schedule(key, q)} and a.id=${q.id}) detail)`
      : undefined
  async function read(executor: Database | Transaction) {
    const [row] = (
      await executor.execute<{
        appointment: Record<string, unknown> | null
        result: PageResult | null
        pending: number
        version: number
        at: string | null
        started: string
        day: string
        deadline: string | null
      }>(sql`select ${projection ?? sql`null`} as result, ${appointment ?? sql`null`} as appointment, s.version, ${dateTime(sql`c.at`)} as at, c.started_at_ms as started, c.day::text,
      case when ${q.resource === 'clock'} then (select count(*)::int from recoveries
        where session_id = s.id and status = 'open') end as pending,
      case when c.at is not null or ${q.resource === 'clock'} then (
        ${nextDeadline}
      ) end as deadline
      from sessions s left join simulation_clocks c on c.session_id = s.id where s.id = ${key}`)
    ).rows
    if (!row) return null
    const clock = row.at ? { at: row.at, startedAt: Number(row.started), day: row.day } : undefined
    const simulatedAt = simulatedTime(clock, now)
    if (clock && (clock.day !== simulatedAt.slice(0, 10) || (row.deadline && row.deadline <= simulatedAt))) {
      return 'expired' as const
    }
    const meta = { version: row.version, serverNow: now }
    if (q.resource === 'clock')
      return { data: { pendingCount: row.pending, clock: clock ?? null, simulatedAt, nextCloseAt: row.deadline }, meta }
    if (q.resource === 'session') return { data: { workspace, ...meta }, meta }
    if (appointment || (q.resource === 'events' && !row.result))
      return { data: row.appointment ?? ('missingAppointment' as const), meta }
    if (row.result) return { data: pageResult(row.result, q), meta }
    return { data: await project(executor, key, q), meta }
  }
  if (appointment || projection || q.resource === 'session' || q.resource === 'clock') return read(db)
  return db.transaction(read, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}

export function eligibleCandidates(
  slot: {
    center_id: string | SQL
    specialty_code: string | SQL
    starts_at: string | SQL
    duration_minutes: number | SQL
  },
  id: string | SQL,
) {
  // R3 y R6. Excluir ofertas previas del cupo y cualquier cita solapada del paciente.
  const overlap = sql`a.starts_at < ${slot.starts_at}::timestamp + make_interval(mins => ${slot.duration_minutes})
      and a.starts_at + make_interval(mins => a.duration_minutes) > ${slot.starts_at}::timestamp`
  return sql`and w.center_id = ${slot.center_id} and w.specialty_code = ${slot.specialty_code}
      and not exists (select 1 from offers o where o.session_id = w.session_id
        and o.appointment_id = ${id} and o.patient_id = w.patient_id)
      and not exists (select 1 from appointments a where a.session_id = w.session_id
        and a.id <> ${id} and a.patient_id = w.patient_id and a.status not in ('cancelada', 'no_asistio')
        and ${overlap})
      and not exists (select 1 from offers o join appointments a
        on a.session_id = o.session_id and a.id = o.appointment_id
        where o.session_id = w.session_id and o.patient_id = w.patient_id and o.reply = 'pending'
        and ${overlap})`
}

export const nextDeadline = sql`select ${dateTime(sql`min(case when r.status = 'open' then a.starts_at
          else a.starts_at + make_interval(mins => a.duration_minutes) end)`)}
        from appointments a left join recoveries r on r.session_id = a.session_id and r.appointment_id = a.id
        where a.session_id = s.id and (a.status in ('agendada', 'confirmada') or r.status = 'open')`
