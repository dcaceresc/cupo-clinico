import { writeResource } from '../../server/api/mutations.ts'
import { resourceQuery } from '../../server/api/resources.ts'
import { memoryResource } from '../../src/lib/memory-resources.ts'
import { postgresResource } from '../../server/repositories/postgres-resources.ts'
import { resourceReader } from '../../server/services/resource-service.ts'
import type { Resource } from '../../src/lib/agenda-query.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { eq, sql } from 'drizzle-orm'
import { DatabaseError } from 'pg'
import { migrateDatabase } from '../../server/db/migrate.ts'
import { connectLocal } from '../../server/db/local.ts'
import { appointmentRow, templateId } from '../../server/db/rows.ts'
import { seedDemo } from '../../server/db/seed.ts'
import {
  appointments, attendanceHistory, centers, patients, recoveries, sessions, specialties, waitingList,
} from '../../server/db/schema.ts'
import data from '../../src/data/demo.json' with { type: 'json' }

import { initialState } from '../../src/lib/agenda.ts'
import { postgresAgendas, pruneSessions } from '../../server/repositories/postgres-agendas.ts'
import { readTemplate } from '../../server/repositories/postgres-read.ts'
import { storedAgendas } from '../../server/repositories/agenda-repository.ts'
import { postgresAPI, postgresService } from '../../server/postgres-api.ts'
import { agendaAPI } from '../../server/agenda-api.ts'
import type { AgendaRequest } from '../../src/lib/agenda-types.ts'
import type { AgendaResponse } from '../../src/lib/agenda-query.ts'

const { db, close } = connectLocal('test')

before(async () => {
  const result = await db.execute(sql`select current_database() as name`)
  assert.equal(result.rows[0].name, 'cupo_test')
  await migrateDatabase(db)
  await seedDemo(db)
})
after(close)

test('R1: repeat migrations and seed without changing the demo appointments', async () => {
  await migrateDatabase(db)
  assert.equal(await seedDemo(db), false)
  const rows = await db.select({
    cita_id: appointments.id,
    fecha_hora: sql<string>`to_char(${appointments.startsAt}, 'YYYY-MM-DD HH24:MI')`,
    duracion_min: appointments.durationMinutes,
    profesional_id: appointments.professionalId,
    box: appointments.box,
    especialidad: specialties.name,
    especialidad_codigo: appointments.specialtyCode,
    tipo_consulta_codigo: appointments.consultationType,
    paciente_id: appointments.patientId,
    tipo_identificador: patients.identifierType,
    estado: appointments.status,
    centro_id: appointments.centerId,
  }).from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(specialties, eq(specialties.code, appointments.specialtyCode))
    .where(eq(appointments.sessionId, templateId))
    .orderBy(appointments.id)
  assert.deepEqual(rows, data.agenda.toSorted((a, b) => a.cita_id.localeCompare(b.cita_id)))
})

test('R3: preserve both centers and the full waiting list', async () => {
  const sites = await db.select({
    centro_id: centers.id, nombre: centers.name, codigo_deis: centers.deisCode,
    region_codigo: centers.regionCode, comuna_codigo: centers.communeCode,
  }).from(centers).orderBy(centers.id)
  assert.deepEqual(sites, data.centros)
  const list = await db.select({
    paciente_id: waitingList.patientId,
    tipo_identificador: patients.identifierType,
    centro_id: waitingList.centerId,
    especialidad: specialties.name,
    especialidad_codigo: waitingList.specialtyCode,
    prioridad: waitingList.priority,
    fecha_ingreso: waitingList.entered,
  }).from(waitingList)
    .innerJoin(patients, eq(patients.id, waitingList.patientId))
    .innerJoin(specialties, eq(specialties.code, waitingList.specialtyCode))
    .where(eq(waitingList.sessionId, templateId))
    .orderBy(waitingList.patientId)
  assert.deepEqual(list, data.lista_espera.toSorted((a, b) => a.paciente_id.localeCompare(b.paciente_id)))
})

test('R7: keep repeated historical visits and every attendance outcome', async () => {
  const history = await db.select({
    paciente_id: attendanceHistory.patientId,
    fecha: attendanceHistory.day,
    estado_final: attendanceHistory.status,
  }).from(attendanceHistory).orderBy(attendanceHistory.sourceRow)
  assert.deepEqual(history, data.historial_asistencia)
})

test('R5: reject a recovery linked to an appointment in another session and roll back', async () => {
  const id = randomUUID()
  await assert.rejects(db.transaction(async tx => {
    await tx.insert(sessions).values({ id })
    await tx.insert(recoveries).values({
      sessionId: id, appointmentId: data.agenda[0].cita_id, status: 'open', at: '2026-12-16 08:00',
    })
  }), (error: unknown) => error instanceof Error && error.cause instanceof DatabaseError
    && error.cause.code === '23503' && error.cause.constraint === 'recoveries_appointment_fk')
  assert.equal(await db.$count(sessions, eq(sessions.id, id)), 0)
})

function request(key?: string, input?: AgendaRequest) {
  const url = new URL('http://localhost/api/agenda?appointment=CIT-0068')
  if (key) url.searchParams.set('workspace', key)
  return new Request(url, input && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
}

async function body(response: Response): Promise<AgendaResponse> {
  assert.equal(response.status, 200)
  return response.json()
}

const id = 'CIT-0068'
const cancel = { action: 'cancel', id, at: '2026-12-17 08:55', version: 0 } as const

test('R6: adjacent appointments succeed, overlaps roll back the session version', async t => {
  const key = randomUUID()
  t.after(async () => { await db.delete(sessions).where(eq(sessions.id, key)) })
  const repo = postgresAgendas(db)
  const state = initialState(data)
  const row = state.agenda[0]
  state.agenda = [row, { ...row, cita_id: 'adjacent', fecha_hora: '2026-12-16 09:30' }]
  assert.ok(await repo.save(key, null, { state, version: 1 }))
  const changed = structuredClone(state)
  changed.agenda.push({ ...row, cita_id: 'overlap', fecha_hora: '2026-12-16 09:29' })
  assert.equal(await repo.save(key, '1', { state: changed, version: 2 }, state), false)
  assert.equal((await repo.read(key))?.load().version, 1)
  assert.equal(await db.$count(appointments, eq(appointments.sessionId, key)), 2)
  await db.insert(appointments).values(appointmentRow(key, { ...row, cita_id: 'cancelled', estado: 'cancelada' }))
})

test('R2/R5: concurrent responses commit one offer, one replacement and the original history', async t => {
  assert.deepEqual(await readTemplate(db), data)
  const api = await postgresAPI(db)
  const opened = await body(await api(request(undefined, cancel)))
  const key = opened.workspace
  assert.ok(key)
  t.after(async () => { await db.delete(sessions).where(eq(sessions.id, key)) })
  const second = await body(await api(request(key, { action: 'respond', id, reply: 'rejected', version: 1 })))
  const accept = { action: 'respond', id, reply: 'accepted', version: second.version } as const
  const replies = await Promise.all([api(request(key, accept)), api(request(key, accept))])
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409])
  const resumed = await postgresAPI(db)
  const saved = await body(await resumed(request(key)))
  assert.equal(saved.version, 3)
  assert.deepEqual(saved.state.recoveries[id].offers.map(row => row.reply), ['rejected', 'accepted'])
  assert.equal(saved.state.waiting.length, data.lista_espera.length - 1)
  assert.equal(saved.state.events.length, 5)
  assert.equal(saved.state.events[0].at, cancel.at)
  assert.equal(await db.$count(appointments, eq(appointments.sessionId, key)), data.agenda.length + 1)
  assert.deepEqual(saved.state, (await body(replies.find(r => r.ok)!)).state)
})

test('R1: clock precision survives reload and concurrent closures stay isolated', async t => {
  let now = 100
  const start = { action: 'clock', at: '2026-12-17 09:00', version: 0 } as const
  const api = await postgresAPI(db, null, () => now)
  const create = async () => {
    const key = (await body(await api(request(undefined, start)))).workspace
    assert.ok(key)
    t.after(async () => { await db.delete(sessions).where(eq(sessions.id, key)) })
    return key
  }
  const first = await create()
  const second = await create()
  await body(await api(request(first, { ...cancel, version: 1 })))
  const resume = await postgresAPI(db, null, () => now)
  const restored = await body(await resume(request(first)))
  assert.equal(restored.state.recoveries[id].at, '2026-12-17 09:00:00')
  assert.equal(restored.state.clock?.startedAt, now)
  now += 90 * 60_000
  const results = await Promise.all([resume(request(second)), resume(request(second))])
  for (const response of results) {
    const saved = await body(response)
    assert.equal(saved.version, 2)
    assert.equal(saved.state.recoveries[id], undefined)
    assert.equal(saved.state.events.filter(row => row.appointment === id).length, 1)
    assert.equal(saved.state.events.find(row => row.appointment === id)?.at, '2026-12-17 10:30')
  }
})

test('R5: cutover and rollback keep each session writing to its original store', async t => {
  const records = new Map<string, string>()
  const store = {
    async read(key: string) { return records.get(key) ?? null },
    async compareAndSet(key: string, prior: string | null, next: string) {
      if ((records.get(key) ?? null) !== prior) return false
      records.set(key, next)
      return true
    },
  }
  const legacy = agendaAPI(store)
  const old = await body(await legacy(request(undefined, cancel)))
  const active = await postgresAPI(db, storedAgendas(store))
  const current = await body(await active(request(undefined, cancel)))
  const key = current.workspace
  assert.ok(key)
  t.after(async () => { await db.delete(sessions).where(eq(sessions.id, key)) })
  const input = { action: 'respond', id, reply: 'rejected', version: 1 } as const
  await body(await active(request(old.workspace, input)))
  assert.equal((await body(await legacy(request(old.workspace)))).version, 2)
  const reverted = await postgresAPI(db, storedAgendas(store), Date.now, true)
  await body(await reverted(request(key, input)))
  const after = await body(await reverted(request(undefined, cancel)))
  assert.ok(after.workspace && records.has(after.workspace))
  assert.equal(records.has(key), false)
  assert.equal((await body(await active(request(key)))).version, 2)
})

test('Cleanup removes only expired test sessions and protects the template', async () => {
  const key = randomUUID()
  await db.insert(sessions).values({ id: key, updatedAt: new Date(0) })
  assert.equal(await pruneSessions(db, new Date(1)), 1)
  assert.equal(await db.$count(sessions, eq(sessions.id, templateId)), 1)
})

function query(resource: Resource, filters = '', appointment = id) {
  const parsed = resourceQuery(resource, new URLSearchParams(filters), appointment)
  assert.ok(parsed)
  return parsed
}

test('R1/R7: SQL resources match the demo and isolate appointment projections', async () => {
  const state = initialState(data)
  for (const [resource, params] of [
    ['appointments', 'limit=7'], ['appointments', 'group=history&page=999&patient=pac-0'],
    ['appointments', 'group=confirmed&desde=2026-12-17&hasta=2026-12-17&center=CEN-01&box=B1'],
    ['waiting', 'priority=Alta&center=CEN-01&limit=5'], ['appointment', ''], ['events', ''],
    ['reminders', 'limit=100'], ['metrics', ''], ['clock', ''], ['specialties', ''], ['centers', ''],
    ['professionals', ''], ['boxes', ''], ['slots', ''], ['offers', ''], ['candidates', ''],
  ] as const) {
    const q = query(resource, params)
    const result = await postgresResource(db, null, q, 123)
    assert.ok(result && result !== 'expired')
    assert.deepEqual(result.data, memoryResource(data, state, q, 123), resource)
  }
})

test('R3/R5: project only open slots, eligible candidates, events and scoped offers', async t => {
  const api = await postgresAPI(db)
  const opened = await body(await api(request(undefined, cancel)))
  const key = opened.workspace
  assert.ok(key)
  t.after(async () => { await db.delete(sessions).where(eq(sessions.id, key)) })
  await body(await api(request(key, { ...cancel, id: 'CIT-0069', version: 1 })))
  const record = await postgresAgendas(db).read(key)
  assert.ok(record)
  const next = await postgresResource(db, key, query('candidates', 'limit=1'), 123)
  assert.ok(next && next !== 'expired' && typeof next.data === 'object' && 'items' in next.data && Array.isArray(next.data.items))
  assert.equal(next.data.items[0].paciente_id, 'PAC-031')
  for (const resource of ['offers', 'slots', 'candidates', 'events', 'metrics', 'clock'] as const) {
    const q = query(resource, resource === 'offers' ? 'reply=pending&appointment=' + id : '')
    const result = await postgresResource(db, key, q, 123)
    assert.ok(result && result !== 'expired')
    assert.deepEqual(result.data, memoryResource(data, record.load().state, q, 123), resource)
  }
  for (const search of ['cit0068', 'pac-022', 'pendiente', 'Rechazó', 'sin coincidencias']) {
    const q = query('offers', 'limit=1&search=' + encodeURIComponent(search))
    const result = await postgresResource(db, key, q, 123)
    assert.ok(result && result !== 'expired')
    assert.deepEqual(result.data, memoryResource(data, record.load().state, q, 123), search)
  }
  assert.equal(await postgresResource(db, randomUUID(), query('events'), 0), null)
})

test('R1: apply outstanding closures once before a paged read at the exact deadline', async t => {
  let now = 0
  const api = await postgresAPI(db, null, () => now)
  const start = await body(await api(request(undefined, { action: 'clock', at: '2026-12-17 10:29', version: 0 })))
  const key = start.workspace
  assert.ok(key)
  t.after(async () => { await db.delete(sessions).where(eq(sessions.id, key)) })
  const service = await postgresService(db, null, () => now)
  const read = resourceReader({ database: () => db, legacy: service, service: async () => service, now: () => now })
  now = 60_000
  const results = await Promise.all([read(key, query('appointment')), read(key, query('appointment'))])
  for (const result of results) {
    assert.ok(typeof result !== 'string')
    assert.equal(result.meta.version, 2)
    assert.equal((result.data as { estado: string }).estado, 'no_asistio')
  }
})

test('CA1: paginate 5000 waiting entries by clinical priority, admission and patient without gaps', async t => {
  const key = randomUUID()
  const prefix = 'TEST-' + key + '-'
  const { centro_id, especialidad_codigo } = data.lista_espera[0]
  const rows = Array.from({ length: 5000 }, (_, index) => ({
    patientId: prefix + String(index).padStart(4, '0'),
    priority: (['Media', 'Baja', 'Alta'] as const)[index % 3],
    entered: '2026-11-' + String(28 - index % 28).padStart(2, '0'),
    centerId: centro_id, specialtyCode: especialidad_codigo, sessionId: key,
  }))
  await db.transaction(async tx => {
    await tx.insert(sessions).values({ id: key })
    await tx.insert(patients).values(rows.map(row => ({ id: row.patientId, identifierType: '7' })))
    await tx.insert(waitingList).values(rows)
  })
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
    await db.delete(patients).where(sql`${patients.id} like ${prefix + '%'}`)
  })
  const order = ['Alta', 'Media', 'Baja']
  const expected = rows.sort((a, b) => order.indexOf(a.priority) - order.indexOf(b.priority)
    || a.entered.localeCompare(b.entered) || a.patientId.localeCompare(b.patientId))
  const seen = []
  for (let page = 1; page <= 50; page++) {
    const result = await postgresResource(db, key, query('waiting', 'page=' + page + '&limit=100'), 0)
    assert.ok(result && typeof result === 'object' && typeof result.data === 'object' && 'items' in result.data)
    assert.deepEqual(result.data.pagination, { page, limit: 100, total: 5000 })
    assert.ok(Array.isArray(result.data.items))
    assert.equal(result.data.items.length, 100)
    for (const row of result.data.items) seen.push(row.paciente_id)
  }
  assert.deepEqual(seen, expected.map(row => row.patientId))
})

test('R2/R5/R6: v1 competing resets and acceptances commit exactly once across services', async t => {
  const workspace = randomUUID()
  const clients = await Promise.all([postgresService(db, null, () => 0), postgresService(db, null, () => 0)])
  t.after(async () => { await db.delete(sessions).where(eq(sessions.id, workspace)) })

  function write(client: number, action: 'reset' | 'cancel' | 'offer' | 'reply', payload: object, target = id) {
    const request = new Request('http://localhost/api/v1/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    })
    return writeResource(request, action === 'reset' ? null : workspace, action, target, async () => clients[client])
  }

  const resets = await Promise.all(clients.map((_, i) => write(i, 'reset', { workspace, at: '2026-12-17 09:00' })))
  assert.deepEqual(resets.map(response => response.status).sort(), [200, 409])
  const cancelled = await write(0, 'cancel', { version: 1 })
  assert.equal(cancelled.status, 200)
  const pending = await (await write(1, 'offer', { version: 2 })).json()
  assert.equal(pending.data.offer.id, id + ':PAC-022')
  assert.equal(pending.data.version, 2)
  const accept = { version: 2, reply: 'accepted' }
  const results = await Promise.all(clients.map((_, i) => write(i, 'reply', accept, pending.data.offer.id)))
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409])
  const record = (await postgresAgendas(db).read(workspace))!.load()
  assert.equal(record.version, 3)
  assert.equal(record.state.recoveries[id].status, 'assigned')
  assert.deepEqual(record.state.recoveries[id].offers.map(row => row.reply), ['accepted'])
  assert.equal(record.state.events.filter(row => row.appointment === id).length, 3)
  assert.equal(record.state.waiting.length, data.lista_espera.length - 1)
  assert.equal(record.state.agenda.filter(row => row.cita_id === id + '-R').length, 1)
})
