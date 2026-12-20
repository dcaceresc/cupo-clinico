import type { Appointment, Clock } from './agenda-types.ts'

export const reference = '2026-12-16 12:00'
export const firstMinute = '2026-12-16 00:00'
export const lastMinute = '2026-12-18 23:59'

export const minute = 60_000
// Usar UTC solo para calcular diferencias entre las horas locales de la simulación.
export const stamp = (value: string) => Date.parse(value.replace(' ', 'T') + (value.length === 10 ? 'T00:00Z' : 'Z'))
export const end = (appointment: Appointment) => stamp(appointment.fecha_hora) + appointment.duracion_min * minute

const localTime = (milliseconds: number) => new Date(milliseconds).toISOString().slice(0, 19).replace('T', ' ')
export const manualAbsenceStart = (row: Appointment) => localTime(stamp(row.fecha_hora) + minute).slice(0, 16)

// El tiempo transcurrido permite recuperar los segundos al recargar o volver de una pestaña suspendida.
export function simulatedTime(clock: Clock | undefined, now: number) {
  if (!clock) return reference + ':00'
  const elapsed = Math.max(0, now - clock.startedAt)
  return localTime(Math.min(stamp(clock.at) + elapsed, stamp(lastMinute) + 59_000))
}

// El navegador solicita la actualización al alcanzar el primer vencimiento o cambiar el día.
export function needsClockRefresh(clock: Clock | null, nextCloseAt: string | null, current: string) {
  if (!clock) return false
  const day = clock.day ?? clock.at.slice(0, 10)
  return !current.startsWith(day) || (nextCloseAt !== null && current >= nextCloseAt)
}

export function validTime(at: unknown): at is string {
  return (
    typeof at === 'string' &&
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(at) &&
    Number.isFinite(stamp(at)) &&
    localTime(stamp(at)).slice(0, at.length) === at &&
    at >= firstMinute
  )
}

export function automaticCloseTime(row: Appointment) {
  if (!['agendada', 'confirmada'].includes(row.estado)) return null
  return localTime(end(row)).slice(0, 16)
}

export function firstDeadline(other: string | null, target: string | null) {
  return target && (!other || target < other) ? target : other
}
