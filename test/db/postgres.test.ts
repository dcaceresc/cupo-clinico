import { drizzle } from 'drizzle-orm/node-postgres'
import type { AgendaMutation } from '../../src/lib/agenda-types.ts'
import { waitingFixture } from '../../scripts/waiting-fixture.ts'
import { writeResource } from '../../server/api/mutations.ts'
import { readResource, resourceQuery } from '../../server/api/resources.ts'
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
  appointments,
  attendanceHistory,
  centers,
  patients,
  recoveries,
  sessions,
  specialties,
  waitingList,
} from '../../server/db/schema.ts'
import data from '../../src/data/demo.json' with { type: 'json' }

import { initialState, processMutation } from '../../src/lib/agenda.ts'
import { pruneSessions } from '../../server/repositories/postgres-agendas.ts'
import { readTemplate, readSession } from './read-state.ts'
import { changes, flush } from '../../server/repositories/postgres-changes.ts'
import { postgresAgenda } from '../../server/services/postgres-agenda.ts'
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
  const rows = await db
    .select({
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
    })
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(specialties, eq(specialties.code, appointments.specialtyCode))
    .where(eq(appointments.sessionId, templateId))
    .orderBy(appointments.id)
  assert.deepEqual(
    rows,
    data.agenda.toSorted((a, b) => a.cita_id.localeCompare(b.cita_id)),
  )
})

test('R3: preserve both centers and the full waiting list', async () => {
  const sites = await db
    .select({
      centro_id: centers.id,
      nombre: centers.name,
      codigo_deis: centers.deisCode,
      region_codigo: centers.regionCode,
      comuna_codigo: centers.communeCode,
    })
    .from(centers)
    .orderBy(centers.id)
  assert.deepEqual(sites, data.centros)
  const list = await db
    .select({
      paciente_id: waitingList.patientId,
      tipo_identificador: patients.identifierType,
      centro_id: waitingList.centerId,
      especialidad: specialties.name,
      especialidad_codigo: waitingList.specialtyCode,
      prioridad: waitingList.priority,
      fecha_ingreso: waitingList.entered,
    })
    .from(waitingList)
    .innerJoin(patients, eq(patients.id, waitingList.patientId))
    .innerJoin(specialties, eq(specialties.code, waitingList.specialtyCode))
    .where(eq(waitingList.sessionId, templateId))
    .orderBy(waitingList.patientId)
  assert.deepEqual(
    list,
    data.lista_espera.toSorted((a, b) => a.paciente_id.localeCompare(b.paciente_id)),
  )
})

test('R7: keep repeated historical visits and every attendance outcome', async () => {
  const history = await db
    .select({
      paciente_id: attendanceHistory.patientId,
      fecha: attendanceHistory.day,
      estado_final: attendanceHistory.status,
    })
    .from(attendanceHistory)
    .orderBy(attendanceHistory.sourceRow)
  assert.deepEqual(history, data.historial_asistencia)
})

test('R5: reject a recovery linked to an appointment in another session and roll back', async () => {
  const id = randomUUID()
  await assert.rejects(
    db.transaction(async tx => {
      await tx.insert(sessions).values({ id })
      await tx.insert(recoveries).values({
        sessionId: id,
        appointmentId: data.agenda[0].cita_id,
        status: 'open',
        at: '2026-12-16 08:00',
      })
    }),
    (error: unknown) =>
      error instanceof Error &&
      error.cause instanceof DatabaseError &&
      error.cause.code === '23503' &&
      error.cause.constraint === 'recoveries_appointment_fk',
  )
  assert.equal(await db.$count(sessions, eq(sessions.id, id)), 0)
})

const id = 'CIT-0068'
const cancel = { action: 'transition', status: 'cancelada', id, version: 0 } as const

test('R6: adjacent appointments succeed, overlaps roll back the session version', async t => {
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  const row = initialState(data).agenda[0]
  await db.insert(sessions).values({ id: key, version: 1 })
  await db.insert(appointments).values(appointmentRow(key, row))
  const batch = changes()
  batch.replacement = { ...row, cita_id: 'adjacent', fecha_hora: '2026-12-16 09:30' }
  await db.transaction(tx => flush(tx, key, batch))
  batch.replacement = { ...row, cita_id: 'overlap', fecha_hora: '2026-12-16 09:29' }
  await assert.rejects(
    db.transaction(tx => flush(tx, key, batch, true)),
    (error: unknown) => error instanceof Error && error.cause instanceof DatabaseError && error.cause.code === '23P01',
  )
  assert.equal((await readSession(db, key))?.version, 1)
  assert.equal(await db.$count(appointments, eq(appointments.sessionId, key)), 2)
  await db.insert(appointments).values(appointmentRow(key, { ...row, cita_id: 'cancelled', estado: 'cancelada' }))
})

test('R2/R5: concurrent responses commit one offer, one replacement and the original history', async t => {
  assert.deepEqual(await readTemplate(db), data)
  const service = postgresAgenda(db, () => 0)
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  await service.mutate(key, { action: 'clock', at: '2026-12-17 08:55', version: 0 }, true)
  await service.mutate(key, { ...cancel, version: 1 })
  await service.mutate(key, { action: 'reply', id, patient: 'PAC-022', reply: 'rejected', version: 2 })
  const accept = { action: 'reply', id, patient: 'PAC-014', reply: 'accepted', version: 3 } as const
  const replies = await Promise.all([service.mutate(key, accept), service.mutate(key, accept)])
  assert.equal(replies.filter(r => r === 'conflict').length, 1)
  const saved = (await readSession(db, key))!
  assert.equal(saved.version, 4)
  assert.deepEqual(
    saved.state.recoveries[id].offers.map(row => row.reply),
    ['rejected', 'accepted'],
  )
  assert.equal(saved.state.waiting.length, data.lista_espera.length - 1)
  assert.equal(saved.state.events.filter(e => e.appointment === id).length, 5)
  assert.equal(await db.$count(appointments, eq(appointments.sessionId, key)), data.agenda.length + 1)
})

test('R1: clock precision survives reload and concurrent closures stay isolated', async t => {
  let now = 100
  const start = { action: 'clock', at: '2026-12-17 09:00', version: 0 } as const
  const api = postgresAgenda(db, () => now)
  const create = async () => {
    const key = randomUUID()
    await api.mutate(key, start, true)
    assert.ok(key)
    t.after(async () => {
      await db.delete(sessions).where(eq(sessions.id, key))
    })
    return key
  }
  const first = await create()
  const second = await create()
  await api.mutate(first, { ...cancel, version: 1 })
  const resume = postgresAgenda(db, () => now)
  const restored = (await readSession(db, first))!
  assert.equal(restored.state.recoveries[id].at, '2026-12-17 09:00:00')
  assert.equal(restored.state.clock?.startedAt, now)
  now += 90 * 60_000
  const results = await Promise.all([resume.session(second), resume.session(second)])
  for (const response of results) {
    assert.ok(typeof response !== 'string' && response.version === 2)
    const saved = (await readSession(db, second))!
    assert.equal(saved.version, 2)
    assert.equal(saved.state.recoveries[id], undefined)
    assert.equal(saved.state.events.filter(row => row.appointment === id).length, 1)
    assert.equal(saved.state.events.find(row => row.appointment === id)?.at, '2026-12-17 10:30')
  }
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
    ['appointments', 'limit=7'],
    ['appointments', 'limit=7&patient=unknown'],
    ['appointments', 'limit=7&page=9007199254740991'],
    ['waiting', 'limit=7&page=999'],
    ['boxes', 'center=unknown'],
    ['appointments', 'group=history&page=999&patient=pac-0'],
    ['appointments', 'group=confirmed&desde=2026-12-17&hasta=2026-12-17&center=CEN-01&box=B1'],
    ['waiting', 'priority=Alta&center=CEN-01&limit=5'],
    ['appointment', ''],
    ['events', ''],
    ['reminders', 'limit=100'],
    ['metrics', ''],
    ['clock', ''],
    ['specialties', ''],
    ['centers', ''],
    ['professionals', ''],
    ['boxes', ''],
    ['slots', ''],
    ['offers', ''],
    ['candidates', ''],
  ] as const) {
    const q = query(resource, params)
    const result = await postgresResource(db, null, q, 123)
    assert.ok(result && result !== 'expired')
    assert.deepEqual(result.data, memoryResource(data, state, q, 123), resource)
  }
})

test('R3/R5: project only open slots, eligible candidates, events and scoped offers', async t => {
  const api = postgresAgenda(db)
  const key = randomUUID()
  await api.mutate(key, cancel, true)
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  await api.mutate(key, { ...cancel, id: 'CIT-0069', version: 1 })
  const record = await readSession(db, key)
  assert.ok(record)
  const next = await postgresResource(db, key, query('candidates', 'limit=1'), 123)
  assert.ok(
    next &&
      next !== 'expired' &&
      typeof next.data === 'object' &&
      'items' in next.data &&
      Array.isArray(next.data.items),
  )
  assert.equal(next.data.items[0].paciente_id, 'PAC-031')
  for (const resource of ['offers', 'slots', 'candidates', 'events', 'metrics', 'clock'] as const) {
    const q = query(resource, resource === 'offers' ? 'reply=pending&appointment=' + id : '')
    const result = await postgresResource(db, key, q, 123)
    assert.ok(result && result !== 'expired')
    assert.deepEqual(result.data, memoryResource(data, record.state, q, 123), resource)
  }
  for (const search of ['cit0068', 'pac-022', 'pendiente', 'Rechazó', 'sin coincidencias']) {
    const q = query('offers', 'limit=1&search=' + encodeURIComponent(search))
    const result = await postgresResource(db, key, q, 123)
    assert.ok(result && result !== 'expired')
    assert.deepEqual(result.data, memoryResource(data, record.state, q, 123), search)
  }
  assert.equal(await postgresResource(db, randomUUID(), query('events'), 0), null)
})

test('R1: apply outstanding closures once before a paged read at the exact deadline', async t => {
  let now = 0
  const api = postgresAgenda(db, () => now)
  const key = randomUUID()
  await api.mutate(key, { action: 'clock', at: '2026-12-17 10:29', version: 0 }, true)
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  const service = postgresAgenda(db, () => now)
  const read = resourceReader({ database: () => db, service: () => service, now: () => now })
  now = 60_000
  const results = await Promise.all([read(key, query('appointment')), read(key, query('appointment'))])
  for (const result of results) {
    assert.ok(typeof result !== 'string')
    assert.equal(result.meta.version, 2)
    assert.equal((result.data as { estado: string }).estado, 'no_asistio')
  }
})

test('CA1: paginate 5000 waiting entries by clinical priority, admission and patient without gaps', async t => {
  const { key, rows, cleanup } = await waitingFixture(db)
  t.after(cleanup)
  const order = ['Alta', 'Media', 'Baja']
  const expected = rows.sort(
    (a, b) =>
      order.indexOf(a.priority) - order.indexOf(b.priority) ||
      a.entered.localeCompare(b.entered) ||
      a.patientId.localeCompare(b.patientId),
  )
  const seen = []
  for (let page = 1; page <= 50; page++) {
    const result = await postgresResource(db, key, query('waiting', 'page=' + page + '&limit=100'), 0)
    assert.ok(result && typeof result === 'object' && typeof result.data === 'object' && 'items' in result.data)
    assert.deepEqual(result.data.pagination, { page, limit: 100, total: 5000 })
    assert.ok(Array.isArray(result.data.items))
    assert.equal(result.data.items.length, 100)
    for (const row of result.data.items) seen.push(row.paciente_id)
  }
  assert.deepEqual(
    seen,
    expected.map(row => row.patientId),
  )
})

test('R2/R5/R6: v1 competing resets and acceptances commit exactly once across services', async t => {
  const workspace = randomUUID()
  const clients = [postgresAgenda(db, () => 0), postgresAgenda(db, () => 0)]
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, workspace))
  })

  function write(client: number, action: 'reset' | 'cancel' | 'offer' | 'reply', payload: object, target = id) {
    const request = new Request('http://localhost/api/v1/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    return writeResource(request, action === 'reset' ? null : workspace, action, target, () => clients[client])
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
  const record = (await readSession(db, workspace))!
  assert.equal(record.version, 3)
  assert.equal(record.state.recoveries[id].status, 'assigned')
  assert.deepEqual(
    record.state.recoveries[id].offers.map(row => row.reply),
    ['accepted'],
  )
  assert.equal(record.state.events.filter(row => row.appointment === id).length, 3)
  assert.equal(record.state.waiting.length, data.lista_espera.length - 1)
  assert.equal(record.state.agenda.filter(row => row.cita_id === id + '-R').length, 1)
})

const url = 'http://localhost/api/v1/session'
test('R1: v1 session metadata reflects clock closures without exposing the agenda', async t => {
  let now = 0
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  const service = postgresAgenda(db, () => now)
  const read = resourceReader({ database: () => db, service: () => service, now: () => now })
  const get = (workspace: string | null) => readResource(new Request(url), workspace, 'session', undefined, read)
  assert.deepEqual(await (await get(null)).json(), { data: { workspace: null, version: 0, serverNow: 0 } })
  assert.equal((await get(key)).status, 404)
  await service.mutate(key, { action: 'clock', at: '2026-12-17 10:29', version: 0 }, true)
  now = 60000
  const response = await get(key)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { data: { workspace: key, version: 2, serverNow: now } })
})
test('R1: v1 resources return bounded projections and never expose unrelated records', async () => {
  const read = resourceReader({ database: () => db, service: () => postgresAgenda(db), now: () => 0 })
  for (const resource of [
    'appointments',
    'waiting',
    'reminders',
    'events',
    'specialties',
    'centers',
    'professionals',
    'boxes',
    'offers',
    'slots',
  ] as const) {
    const response = await readResource(new Request(url + '?limit=2'), null, resource, 'CIT-0068', read)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const result = await response.json()
    assert.deepEqual(Object.keys(result.data).sort(), ['items', 'pagination'])
    assert.ok(result.data.items.length <= 2)
    assert.equal(result.meta.version, 0)
  }
  const missing = await readResource(new Request(url), null, 'appointment', 'CIT-unknown', read)
  assert.equal(missing.status, 404)
  assert.equal((await missing.json()).error.code, 'missingAppointment')
})

test('R1: bound ordinary writes and reject stale versions before reading appointment data', async t => {
  const { key, cleanup } = await waitingFixture(db)
  t.after(cleanup)
  const queries: string[] = []
  const traced = drizzle(db.$client, {
    logger: {
      logQuery(query) {
        queries.push(query)
      },
    },
  })
  const service = postgresAgenda(traced, () => 0)
  assert.equal(queries.length, 0)
  const target = 'CIT-0054'
  const confirm = { action: 'transition', id: target, status: 'confirmada', version: 0 } as const
  const result = await service.mutate(key, confirm)
  assert.ok(typeof result !== 'string' && result.version === 1)
  assert.ok(queries.length <= 5)
  assert.doesNotMatch(queries.join(' '), /waiting_list|insert into simulation_clocks/i)
  queries.length = 0
  assert.equal(await service.mutate(key, confirm), 'conflict')
  assert.doesNotMatch(queries.join(' '), /appointments|waiting_list|offers|appointment_events/i)
  const clock = await service.mutate(key, { action: 'clock', version: 1, at: '2026-12-17 09:01' })
  assert.ok(typeof clock !== 'string')
  for (const [index, status] of (['llego', 'atendida', 'no_asistio'] as const).entries()) {
    queries.length = 0
    const answer = await service.mutate(key, {
      action: 'transition',
      id: status === 'no_asistio' ? 'CIT-0053' : target,
      status,
      version: index + 2,
    })
    assert.ok(typeof answer !== 'string' && answer.version === index + 3)
    assert.doesNotMatch(queries.join(' '), /waiting_list|insert into simulation_clocks/i)
  }
})

test('R1: roll back failed creation and commit exactly one concurrent first transition', async t => {
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  const service = postgresAgenda(db, () => 0)
  assert.equal(await service.mutate(key, { ...cancel, id: 'unknown' }, true), 'missingAppointment')
  assert.equal(await db.$count(sessions, eq(sessions.id, key)), 0)
  const first = { action: 'transition', status: 'confirmada', id: 'CIT-0053', version: 0 } as const
  const results = await Promise.all([service.mutate(key, first, true), service.mutate(key, first, true)])
  assert.equal(results.filter(item => item === 'conflict').length, 1)
  const saved = await readSession(db, key)
  assert.equal(saved?.version, 1)
  assert.equal(saved?.state.clock, undefined)
  assert.equal(saved?.state.events.length, 1)
  assert.deepEqual(saved?.state.waiting, data.lista_espera)
})

test('R2/R3/R5: match offline replacements, incompatible offers and subsequent cancellation', async t => {
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  const service = postgresAgenda(db, () => 0)
  const expected = initialState(data)
  const sequence: AgendaMutation[] = [
    cancel,
    { ...cancel, id: 'CIT-0053', version: 1 },
    { action: 'reply', id, patient: 'PAC-022', reply: 'accepted', version: 2 },
    { ...cancel, id: id + '-R', version: 3 },
    { action: 'clock', at: '2026-12-17 10:30', version: 4 },
  ]
  for (const input of sequence) {
    assert.equal(processMutation(expected, input, 0).accepted, true)
    const result = await service.mutate(key, input, !input.version)
    assert.ok(typeof result !== 'string')
    const record = await readSession(db, key)
    assert.equal(record?.version, input.version + 1)
    assert.deepEqual(record?.state, expected)
  }
})

test('R1/R2: persist the deadline once when a reply expires at the start of the appointment', async t => {
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  let now = 0
  const service = postgresAgenda(db, () => now)
  const expected = initialState(data)
  const start = { action: 'clock', at: '2026-12-17 09:00', version: 0 } as const
  for (const input of [start, { ...cancel, version: 1 }]) {
    assert.equal(processMutation(expected, input, now).accepted, true)
    await service.mutate(key, input, input === start)
  }
  now = 3600000
  const input = { action: 'reply', id, patient: 'PAC-022', reply: 'accepted', version: 2 } as const
  assert.equal(processMutation(expected, input, now).accepted, false)
  assert.equal(await service.mutate(key, input), 'rejected')
  assert.equal(await service.mutate(key, { ...input, version: 3 }), 'conflict')
  const record = await readSession(db, key)
  assert.equal(record?.version, 3)
  assert.deepEqual(record?.state, expected)
})

test('R1/R2: reuse the clock without resetting seconds and skip the queue for late cancellations', async t => {
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  const queries: string[] = []
  const traced = drizzle(db.$client, {
    logger: {
      logQuery(query) {
        queries.push(query)
      },
    },
  })
  let now = 100
  const service = postgresAgenda(traced, () => now)
  const start = { action: 'clock', at: '2026-12-17 09:00', version: 0 } as const
  await service.mutate(key, start, true)
  now += 1000
  queries.length = 0
  const same = await service.mutate(key, { ...start, version: 1 })
  assert.ok(typeof same !== 'string' && 'clock' in same && same.clock?.startedAt === 100)
  assert.equal(same.version, 2)
  const answer = await service.mutate(key, { ...cancel, version: 2 })
  assert.ok(typeof answer !== 'string' && 'recovery' in answer && answer.recovery === 'late')
  assert.doesNotMatch(queries.join(' '), /waiting_list|insert into simulation_clocks/i)
})

test('R3/R5: advance unanswered offers in order until exhaustion and reject stale replies', async t => {
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  const service = postgresAgenda(db, () => 0)
  const expected = initialState(data)
  let input: AgendaMutation = cancel
  for (let index = 0; index <= data.lista_espera.length; index++) {
    assert.ok(processMutation(expected, input, 0).accepted)
    const result = await service.mutate(key, input, index === 0)
    assert.ok(typeof result !== 'string' && 'offer' in result)
    if (!result.offer) {
      assert.equal(result.recovery, 'exhausted')
      assert.equal(await service.mutate(key, { action: 'offer', id, version: result.version }), 'rejected')
      break
    }
    assert.equal(result.offer.paciente_id, expected.recoveries[id].offers.at(-1)?.paciente_id)
    input = { action: 'reply', id, patient: result.offer.paciente_id, reply: 'unanswered', version: result.version }
  }
  const saved = await readSession(db, key)
  assert.ok(saved)
  assert.equal(saved.state.recoveries[id].status, 'exhausted')
  assert.deepEqual(saved.state, expected)
  assert.equal(
    await service.mutate(key, { action: 'reply', id, patient: 'PAC-022', reply: 'accepted', version: saved.version }),
    'conflict',
  )
})

test('R2/R5: read each resource in one statement and match the cancellation response', async t => {
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  const service = postgresAgenda(db, () => 0)
  await service.mutate(key, { action: 'clock', at: '2026-12-17 08:55', version: 0 }, true)
  const result = await service.mutate(key, { ...cancel, version: 1 })
  assert.ok(typeof result !== 'string' && 'pendingOffer' in result && result.pendingOffer)
  const queries: string[] = []
  const traced = drizzle(db.$client, {
    logger: {
      logQuery(statement) {
        queries.push(statement)
      },
    },
  })
  for (const name of [
    'clock',
    'appointment',
    'events',
    'slots',
    'offers',
    'metrics',
    'reminders',
    'candidates',
    'session',
    'specialties',
    'professionals',
    'centers',
    'boxes',
    'waiting',
    'appointments',
  ] as const) {
    queries.length = 0
    const read = await postgresResource(
      traced,
      key,
      query(name, name === 'offers' ? 'appointment=' + id + '&reply=pending&limit=1' : ''),
      0,
    )
    assert.ok(read && read !== 'expired')
    assert.equal(queries.length, 1, name)
    if (name === 'clock') assert.deepEqual(result.clockView, read.data)
    if (name === 'offers') {
      assert.ok(typeof read.data === 'object' && 'items' in read.data && Array.isArray(read.data.items))
      assert.deepEqual(result.pendingOffer, read.data.items[0])
    }
  }
  queries.length = 0
  const slot = await postgresResource(traced, key, query('candidates', '', 'unknown'), 0)
  assert.ok(slot && slot !== 'expired')
  assert.equal(slot.data, 'missingSlot')
  assert.equal(queries.length, 1)
  const missing = await postgresResource(traced, key, query('events', '', 'unknown'), 0)
  assert.ok(missing && missing !== 'expired' && missing.data === 'missingAppointment')
})

test('R1: discard the initial appointment when an automatic closure precedes arrival', async t => {
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  let now = 0
  const service = postgresAgenda(db, () => now)
  await service.mutate(key, { action: 'clock', at: '2026-12-17 10:29', version: 0 }, true)
  now = 60000
  assert.equal(await service.mutate(key, { action: 'transition', id, status: 'llego', version: 1 }), 'rejected')
  const record = await readSession(db, key)
  assert.equal(record?.version, 2)
  assert.equal(record?.state.agenda.find(item => item.cita_id === id)?.estado, 'no_asistio')
  assert.equal(record?.state.events.filter(event => event.appointment === id).length, 1)
})

test('R1/R5: return the committed clock and newest events after transitions and replies', async t => {
  const key = randomUUID()
  t.after(async () => {
    await db.delete(sessions).where(eq(sessions.id, key))
  })
  const service = postgresAgenda(db, () => 0)
  const actions: AgendaMutation[] = [
    { action: 'clock', at: '2026-12-17 08:55', version: 0 },
    { action: 'transition', id: 'CIT-0054', status: 'confirmada', version: 1 },
    { action: 'transition', id: 'CIT-0054', status: 'llego', version: 2 },
    { ...cancel, version: 3 },
    { action: 'reply', id, patient: 'PAC-022', reply: 'rejected', version: 4 },
    { action: 'reply', id, patient: 'PAC-014', reply: 'accepted', version: 5 },
  ]
  for (const action of actions) {
    const result = await service.mutate(key, action, action.version === 0)
    if (action.action === 'clock') continue
    assert.ok(typeof result !== 'string' && 'newEvents' in result && result.newEvents?.length, JSON.stringify(action))
    const clock = await postgresResource(db, key, query('clock'), 0)
    const history = await postgresResource(db, key, query('events', '', action.id), 0)
    assert.ok(clock && clock !== 'expired')
    assert.deepEqual(result.clockView, clock.data)
    assert.ok(
      history &&
        history !== 'expired' &&
        typeof history.data === 'object' &&
        'items' in history.data &&
        Array.isArray(history.data.items),
    )
    assert.deepEqual(result.newEvents, history.data.items.slice(0, result.newEvents.length))
  }
})

test('CA1/R3: follow waiting cursors both ways, reject mismatched filters and fall back after changes', async t => {
  const { key, cleanup, rows } = await waitingFixture(db, 85)
  t.after(cleanup)
  const read = resourceReader({ database: () => db, service: () => postgresAgenda(db), now: () => 0 })
  const params = (page: number, cursor?: string, filter = '') => {
    const fields = new URLSearchParams({ workspace: key, limit: '7', page: String(page) })
    if (cursor) fields.set('cursor', cursor)
    if (filter) fields.set('priority', filter)
    return fields
  }
  async function get(page: number, cursor?: string, filter = '') {
    const response = await readResource(
      new Request('http://localhost/api/v1/waiting-list?' + params(page, cursor, filter)),
      key,
      'waiting',
      undefined,
      read,
    )
    assert.equal(response.status, 200)
    return (await response.json()) as {
      data: { items: { paciente_id: string }[]; pagination: { total: number; page: number } }
      meta: { nextCursor?: string; previousCursor?: string }
    }
  }
  const first = await get(1)
  assert.ok(first.meta.nextCursor)
  assert.equal(first.meta.previousCursor, undefined)
  let current = first
  const seen = first.data.items.map(row => row.paciente_id)
  for (let page = 2; page <= 13; page++) {
    assert.ok(current.meta.nextCursor)
    current = await get(page, current.meta.nextCursor)
    assert.deepEqual(current, await get(page))
    seen.push(...current.data.items.map(row => row.paciente_id))
  }
  assert.equal(current.meta.nextCursor, undefined)
  assert.equal(new Set(seen).size, rows.length)
  for (let page = 12; page >= 1; page--) {
    assert.ok(current.meta.previousCursor)
    current = await get(page, current.meta.previousCursor)
    assert.deepEqual(current, await get(page))
  }
  const filtered = await get(1, undefined, 'Alta')
  assert.ok(filtered.meta.nextCursor)
  assert.deepEqual(await get(2, filtered.meta.nextCursor, 'Alta'), await get(2, undefined, 'Alta'))
  for (const [name, value] of [
    ['workspace', randomUUID()],
    ['page', '3'],
    ['limit', '6'],
    ['priority', 'Baja'],
    ['patient', 'PAC'],
    ['center', 'CEN-01'],
    ['specialty', 'Cardiología'],
  ]) {
    const fields = params(2, first.meta.nextCursor)
    fields.set(name, value)
    assert.equal(resourceQuery('waiting', fields), null, name)
  }
  await db.transaction(async tx => {
    await tx.execute(sql`delete from waiting_list where session_id=${key} and patient_id=${seen[0]}`)
    await tx.update(sessions).set({ version: 1 }).where(eq(sessions.id, key))
  })
  const updated = await get(2, first.meta.nextCursor)
  assert.deepEqual(updated, await get(2))
  assert.equal(updated.data.items[0].paciente_id, seen[8])
  assert.equal(updated.data.pagination.total, 84)
})

test('R3: break cursor ties by center and specialty for the same patient', async t => {
  const { key, cleanup, rows } = await waitingFixture(db, 1)
  t.after(cleanup)
  const centersList = await db.select().from(centers).limit(2)
  const codes = await db.select().from(specialties).limit(2)
  await db
    .insert(waitingList)
    .values(
      centersList.flatMap(center => codes.map(code => ({ ...rows[0], centerId: center.id, specialtyCode: code.code }))),
    )
    .onConflictDoNothing()
  const expected = await postgresResource(db, key, query('waiting'), 0)
  assert.ok(expected && expected !== 'expired' && typeof expected.data === 'object' && 'items' in expected.data)
  const seen = []
  let cursor = ''
  for (let page = 1; page <= expected.data.items.length; page++) {
    const q = query('waiting', 'workspace=' + key + '&limit=1&page=' + page + cursor)
    const result = await postgresResource(db, key, q, 0)
    assert.ok(result && result !== 'expired' && typeof result.data === 'object' && 'items' in result.data)
    seen.push(...result.data.items)
    if (page < expected.data.items.length) {
      assert.ok('nextCursor' in result.meta && result.meta.nextCursor)
      cursor = '&cursor=' + result.meta.nextCursor
    }
  }
  assert.deepEqual(seen, expected.data.items)
})
