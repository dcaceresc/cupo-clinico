import type { ReadQuery } from '../waiting-cursor.ts'
import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { ResourceQuery } from '../../src/lib/agenda-query.ts'
import { normalizeSearch, replyLabels } from '../../src/lib/agenda-query.ts'
import { absenceWindowStart, reference } from '../../src/lib/agenda.ts'
import { templateId } from '../db/rows.ts'
import { dateTime, precise, eligibleCandidates } from './agenda-sql.ts'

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

export type PageResult = {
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

export function projection(key: string, q: ReadQuery): SQL {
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
    case 'session':
    case 'clock':
      return sql`null`
    case 'appointment':
      return sql`(select row_to_json(detail) from (select ${appointmentFields} ${schedule(key, q)} and a.id=${q.id}) detail)`
    case 'candidates':
      return sql`(select ${waitingQuery(key, q, eligibleCandidates)}
        from appointments slot join recoveries r on r.session_id=slot.session_id and r.appointment_id=slot.id
        where slot.session_id=${key} and slot.id=${q.id} and r.status='open')`
    case 'metrics':
      return sql`(select row_to_json(metrics) from (select count(*) filter (where status <> 'late')::int as released,
        count(*) filter (where status = 'assigned')::int as assigned,
        count(*) filter (where status = 'late')::int as late,
        count(*) filter (where status = 'exhausted')::int as exhausted,
        (select count(*)::int from appointments where session_id = ${templateId} and status = 'cancelada') as previous,
        (select count(*)::int from appointments where session_id = ${key} and status = 'no_asistio') as missed
        from recoveries where session_id = ${key}) metrics)`
    case 'reminders':
      return pageQuery(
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

function waitingQuery(key: string, q: ReadQuery, eligible = sql.empty()) {
  const source = sql`from waiting_list w where w.session_id = ${key} ${eligible} ${patient(sql`w.patient_id`, q)}
    ${q.center ? sql`and w.center_id = ${q.center}` : sql.empty()}
    ${q.specialty ? sql`and w.specialty_code in (select code from specialties where name = ${q.specialty})` : sql.empty()}
    ${q.priority ? sql`and w.priority = ${q.priority}` : sql.empty()}`
  const order = sql`w.priority, w.entered, w.patient_id, w.center_id, w.specialty_code`
  const reverse = sql`w.priority desc, w.entered desc, w.patient_id desc, w.center_id desc, w.specialty_code desc`
  const offset = sql`select w.* ${source} order by ${order} limit ${q.limit}
    offset (select least(${q.page - 1}::bigint, greatest(total - 1, 0) / ${q.limit}::int) * ${q.limit} from totals)`

  // Aplicar el límite antes de resolver pacientes y especialidades, incluso en saltos directos.
  function items(rows: SQL) {
    return sql`(select json_agg(item) from (
      select w.patient_id as paciente_id, p.identifier_type as tipo_identificador,
        w.center_id as centro_id, sp.name as especialidad, w.specialty_code as especialidad_codigo,
        w.priority as prioridad, w.entered::text as fecha_ingreso
      from (${rows}) w join patients p on p.id = w.patient_id join specialties sp on sp.code = w.specialty_code
      order by ${order}
    ) item)`
  }
  let page = items(offset)
  if (q.cursor) {
    const { version, direction, values } = q.cursor
    const previous = direction === 'previous'
    const seek = sql`select w.* ${source} and (${order}) ${previous ? sql`<` : sql`>`} (${sql.join(
      values.map(value => sql`${value}`),
      sql`, `,
    )})
      order by ${previous ? reverse : order} limit ${q.limit}`
    // Si otra acción cambió la sesión, resolver la página solicitada con el nuevo total.
    page = sql`case when s.version = ${version} then ${items(seek)} else ${page} end`
  }
  return sql`(with totals as (select count(*)::int as total ${source})
    select json_build_object('total',total,'items',coalesce(${page},'[]'::json)) from totals)`
}
