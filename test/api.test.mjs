import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { agendaAPI } from '../server/agenda-api.mjs'
import { fileStore } from '../server/store.mjs'

test('La API guarda ofertas, impide borrarlas y rechaza cambios concurrentes obsoletos', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cupo-api-'))
  try {
    const api = agendaAPI(fileStore(directory))
    const request = (method, workspace, payload) => new Request(
      'http://localhost/api/agenda' + (workspace ? '?workspace=' + workspace : ''), {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: payload ? JSON.stringify(payload) : undefined,
      })
    const initial = await api(request('GET'))
    assert.equal((await initial.json()).state.agenda.length, 153)
    const base = { actor: 'Camila Soto', id: 'CIT-0068' }
    const opened = await api(request('POST', null, { ...base, action: 'cancel', at: '2026-12-17 08:55', version: 0 }))
    assert.equal(opened.status, 200)
    const { workspace, version } = await opened.json()
    const input = { ...base, action: 'respond', reply: 'unanswered', at: '2026-12-17 09:00', version }
    const results = await Promise.all([api(request('POST', workspace, input)), api(request('POST', workspace, input))])
    assert.deepEqual(results.map((response) => response.status).sort(), [200, 409])
    assert.equal((await api(request('DELETE', workspace))).status, 405)
    const resumed = await agendaAPI(fileStore(directory))(request('GET', workspace))
    const { state } = await resumed.json()
    assert.equal(state.recoveries['CIT-0068'].offers.length, 2)
    assert.equal(state.recoveries['CIT-0068'].offers[0].reply, 'unanswered')
    assert.equal(state.recoveries['CIT-0068'].offers[1].paciente_id, 'PAC-014')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
