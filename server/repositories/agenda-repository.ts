import type { AgendaState } from '../../src/lib/agenda-types.ts'

export interface AgendaRecord {
  state: AgendaState
  version: number
}

export interface AgendaRepository {
  read(key: string): Promise<{ revision: string; load(): AgendaRecord } | null>
  save(key: string, revision: string | null, record: AgendaRecord, previous?: AgendaState): Promise<boolean>
}
