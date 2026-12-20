import type { WaitingEntry } from '../src/lib/agenda-types.ts'
import assert from 'node:assert/strict'
import data from '../src/data/demo.json' with { type: 'json' }
import { candidates, initialState } from '../src/lib/agenda.ts'

const state = initialState(data)
const slot = state.agenda.find(row => row.cita_id === 'CIT-0068')
assert.ok(slot)
const waiting = state.waiting
state.waiting = Array.from({ length: 5000 }, (_, i) => ({
  ...waiting[i % waiting.length],
  paciente_id: 'SIM-' + String(5000 - i).padStart(4, '0'),
  centro_id: slot.centro_id,
  especialidad: slot.especialidad,
  especialidad_codigo: slot.especialidad_codigo,
}))

// Verificar todas las posiciones sin usar el comparador de la aplicación.
const rank = { Alta: 1, Media: 2, Baja: 3 }
const key = (row: WaitingEntry) => [rank[row.prioridad], row.fecha_ingreso, row.paciente_id].join('/')
const expected = state.waiting.map(key).sort()
const times = []
for (let run = 0; run < 31; run++) {
  const start = performance.now()
  const result = candidates(state, slot)
  times.push(performance.now() - start)
  assert.deepEqual(result.map(key), expected)
}
times.sort((a, b) => a - b)
console.log(
  `Node ${process.version} · ${state.waiting.length} people · ${state.agenda.length} appointments · ${times.length} runs`,
)
console.log(`Order verified. Median candidate filtering and sorting time: ${times[15].toFixed(2)} ms`)
