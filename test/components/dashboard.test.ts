import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppointmentRows } from '../../src/components/appointments/AppointmentRows.tsx'
import { Navigation } from '../../src/components/layout/Navigation.tsx'
import { Pagination } from '../../src/components/ui/Pagination.tsx'
import { Clock } from '../../src/components/simulation/Clock.tsx'
import data from '../../src/data/demo.json' with { type: 'json' }
import { initialState } from '../../src/lib/agenda.ts'

test('R1: render the clock with the provided simulated day and seconds', () => {
  const html = renderToStaticMarkup(createElement(Clock, { time: '2026-12-17 09:31:02' }))
  assert.match(html, /<time [^>]*>17\/12\/2026 09:31:02<\/time>/)
})

test('R1: restrict navigation to the selected profile', () => {
  for (const active of ['agenda', 'waiting', 'report'] as const) {
    const html = renderToStaticMarkup(createElement(Navigation, { active, onSelect: () => {} }))
    const buttons = html.match(/<button [^>]*>/g) ?? []
    const visible = buttons.filter(button => !button.includes('hidden'))
    assert.equal(visible.length, active === 'report' ? 1 : 2)
    assert.equal(visible.filter(button => button.includes('aria-current="page"')).length, 1)
    assert.ok(visible.some(button => button.includes('data-view="' + active + '"')))
    assert.equal(
      visible.some(button => button.includes('data-view="report"')),
      active === 'report',
    )
  }
})

test('R1: disable impossible or pending pages and announce the final partial range', () => {
  function render(page: number, busy = false) {
    return renderToStaticMarkup(
      createElement(Pagination, {
        label: 'Citas',
        empty: '0 citas',
        page,
        total: 15,
        busy,
        onChange: () => {},
      }),
    )
  }
  assert.match(render(1), /id="prev" disabled/)
  assert.match(render(3), /aria-live="polite">15–15 de 15/)
  assert.match(render(3), /id="next" disabled/)
  assert.equal(render(2).match(/disabled/g)?.length ?? 0, 0)
  assert.equal(render(2, true).match(/disabled/g)?.length, 2)
})

test('R7: show risk only on flagged appointments and identify each detail button', () => {
  const rows = initialState(data)
    .agenda.slice(0, 2)
    .map((row, index) => ({ ...row, risk: index === 0 }))
  const html = renderToStaticMarkup(createElement(AppointmentRows, { rows, onDetail: () => {} }))
  assert.equal(html.match(/Riesgo de inasistencia/g)?.length, 1)
  for (const row of rows) assert.ok(html.includes('aria-label="Ver detalle de la cita ' + row.cita_id + '"'))
  const empty = renderToStaticMarkup(createElement(AppointmentRows, { rows: [], onDetail: () => {} }))
  assert.match(empty, /Sin citas para este filtro/)
})
