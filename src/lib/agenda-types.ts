import type demo from '../data/demo.json'

export type DemoData = typeof demo
export type History = DemoData['historial_asistencia']
export type Status = 'agendada' | 'confirmada' | 'llego' | 'atendida' | 'cancelada' | 'no_asistio'
export type NextStatus = Exclude<Status, 'agendada'>
export type Priority = 'Alta' | 'Media' | 'Baja'
export type Appointment = DemoData['agenda'][number] & { estado: Status }
export type WaitingEntry = DemoData['lista_espera'][number] & { prioridad: Priority }
export type Clock = { at: string; startedAt: number; day?: string }
export interface ClockView {
  clock: Clock | null
  simulatedAt: string
  nextCloseAt: string | null
  pendingCount: number
}

export type Reply = 'accepted' | 'rejected' | 'unanswered'

export interface Offer {
  paciente_id: string
  priority: Priority
  entered: string
  at: string
  actor: string
  reply: Reply | 'pending' | 'unavailable'
  respondedAt?: string
  answeredBy?: string
}

export interface Recovery {
  status: 'open' | 'late' | 'exhausted' | 'assigned'
  offers: Offer[]
  at: string
}

export interface AgendaState {
  agenda: Appointment[]
  waiting: WaitingEntry[]
  recoveries: Record<string, Recovery>
  events: { appointment: string; at: string; label: string; detail: string; actor: string }[]
  clock?: Clock
}

export type AgendaAction =
  | { action: 'tick'; id?: string }
  | { action: 'clock'; at: string; id?: string }
  | { action: 'cancel'; id: string; at?: string }
  | { action: 'respond'; id: string; reply: Reply; at?: string }
  | { action: 'transition'; id: string; status: NextStatus; at?: string }

// La API v1 identifica al destinatario de la oferta y nunca recibe la hora de una transición.
export type AgendaMutation =
  | { action: 'clock'; at: string; version: number }
  | { action: 'transition'; id: string; status: NextStatus; version: number }
  | { action: 'offer'; id: string; version: number }
  | { action: 'reply'; id: string; patient: string; reply: Reply; version: number }
