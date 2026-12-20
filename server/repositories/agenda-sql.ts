import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Clock } from '../../src/lib/agenda-types.ts'

export const dateTime = (value: SQL) => sql`to_char(${value}, 'YYYY-MM-DD HH24:MI')`
export const precise = (value: SQL, seconds: SQL) =>
  sql`to_char(${value}, case when ${seconds} then 'YYYY-MM-DD HH24:MI:SS' else 'YYYY-MM-DD HH24:MI' end)`

// R3 y R6. Excluir ofertas previas del cupo y cualquier cita solapada del paciente.
const overlap = sql`a.starts_at < slot.starts_at::timestamp + make_interval(mins => slot.duration_minutes)
      and a.starts_at + make_interval(mins => a.duration_minutes) > slot.starts_at::timestamp`
export const eligibleCandidates = sql`and w.center_id = slot.center_id and w.specialty_code = slot.specialty_code
      and not exists (select 1 from offers o where o.session_id = w.session_id
        and o.appointment_id = slot.id and o.patient_id = w.patient_id)
      and not exists (select 1 from appointments a where a.session_id = w.session_id
        and a.id <> slot.id and a.patient_id = w.patient_id and a.status not in ('cancelada', 'no_asistio')
        and ${overlap})
      and not exists (select 1 from offers o join appointments a
        on a.session_id = o.session_id and a.id = o.appointment_id
        where o.session_id = w.session_id and o.patient_id = w.patient_id and o.reply = 'pending'
        and ${overlap})`

const nextDeadline = sql`select ${dateTime(sql`min(case when r.status = 'open' then a.starts_at
          else a.starts_at + make_interval(mins => a.duration_minutes) end)`)}
        from appointments a left join recoveries r on r.session_id = a.session_id and r.appointment_id = a.id
        where a.session_id = s.id and (a.status in ('agendada', 'confirmada') or r.status = 'open')`

export type ClockRow = {
  at: string | null
  started: string
  day: string
  deadline: string | null
  pending: number | null
}

export function storedClock(row: ClockRow): Clock | undefined {
  if (row.at) return { at: row.at, startedAt: Number(row.started), day: row.day }
}

// Para una escritura, la cita modificada aporta su propio cierre antes y después del cambio.
export function clockFields(includePending: boolean, excludeId?: string) {
  const deadline = excludeId ? sql`${nextDeadline} and a.id <> ${excludeId}` : nextDeadline
  return sql`${dateTime(sql`c.at`)} as at, c.started_at_ms as started, c.day::text,
    case when c.at is not null or ${includePending} then (${deadline}) end as deadline,
    case when ${includePending} then (select count(*)::int from recoveries where session_id=s.id and status='open') end as pending`
}

export const sessionSource = sql`from sessions s left join simulation_clocks c on c.session_id=s.id`
