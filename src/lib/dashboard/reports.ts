import type { AgendaView } from '../agenda-query.ts'
import { normalizePatientCode } from '../agenda-query.ts'
import { $, asDateTime, clearFields, esc, pageSize, renderPagination } from './elements.ts'

export type ReportName = 'history' | 'reminders'
const replies = { pending: 'Pendiente', accepted: 'Aceptó', rejected: 'Rechazó', unanswered: 'No contestó', unavailable: 'Descartada' }
const reportTabs = Array.from($('report-view').querySelectorAll<HTMLButtonElement>('[role="tab"]'))

function selectReportTab(selected: HTMLButtonElement) {
  for (const tab of reportTabs) {
    const active = tab === selected
    tab.setAttribute('aria-selected', String(active))
    tab.tabIndex = active ? 0 : -1
    $(tab.getAttribute('aria-controls')!).hidden = !active
  }
  selected.focus()
}

reportTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectReportTab(tab))
  tab.addEventListener('keydown', event => {
    const count = reportTabs.length
    const targets: Record<string, number> = {
      ArrowRight: (index + 1) % count,
      ArrowLeft: (index + count - 1) % count,
      Home: 0,
      End: count - 1,
    }
    const target = targets[event.key]
    if (target === undefined) return
    event.preventDefault()
    selectReportTab(reportTabs[target])
  })
})

let view: AgendaView

export function renderReport(current: AgendaView) {
  view = current
  const specialty = $('reminders-specialty', HTMLSelectElement)
  if (specialty.options.length === 1) {
    for (const value of view.filters.specialty) specialty.add(new Option(value, value))
  }
  const recoveries = Object.values(view.state.recoveries)
  const metrics = [
    ['Liberados', recoveries.filter((row) => row.status !== 'late').length],
    ['Recuperados', recoveries.filter((row) => row.status === 'assigned').length],
    ['Cancelaciones tardías', recoveries.filter((row) => row.status === 'late').length],
    ['Agotados sin reasignar', recoveries.filter((row) => row.status === 'exhausted').length],
    ['Cancelaciones previas', view.report.previous],
    ['Inasistencias', view.report.missed],
  ]
  $('report-metrics').innerHTML = metrics.map(([label, total]) =>
    `<div class="rounded-xl border border-line bg-canvas p-4"><div><p class="text-xs font-medium text-muted">${label}</p><strong class="mt-2 block text-2xl tabular-nums">${total}</strong></div></div>`).join('')
  renderReminders()
  renderHistory()
}

export function resetReportPage(name: ReportName) {
  reportPages[name] = 0
}

const reportPages = { reminders: 0, history: 0 }

function reportPage<T>(name: ReportName, rows: T[], empty: string) {
  const last = Math.max(0, Math.ceil(rows.length / pageSize) - 1)
  const index = Math.min(reportPages[name], last)
  reportPages[name] = index
  renderPagination(name + '-', index, rows.length, empty)
  return rows.slice(index * pageSize, (index + 1) * pageSize)
}

function renderReminders() {
  const patient = normalizePatientCode($('reminders-search', HTMLInputElement).value)
  const specialty = $('reminders-specialty', HTMLSelectElement).value
  const day = $('reminders-day', HTMLInputElement).value
  const filtered = view.report.reminders.filter(row =>
    (!patient || normalizePatientCode(row.paciente_id).includes(patient))
    && (!specialty || row.especialidad === specialty)
    && row.fecha_hora.startsWith(day))
  const rows = reportPage('reminders', filtered, '0 recordatorios')
  const empty = patient || specialty || day ? 'No hay recordatorios que coincidan con los filtros.' : 'Sin citas pendientes con riesgo registrado.'
  $('reminders').innerHTML = rows.map(row => `<tr><td><strong>${esc(row.paciente_id)}</strong></td><td>${esc(asDateTime(row.fecha_hora))}</td><td>${esc(row.especialidad)}</td><td>${row.absences}</td></tr>`).join('')
    || `<tr><td colspan="4" class="empty">${empty}</td></tr>`
}

const normalizeSearch = (value: string) => normalizePatientCode(value).normalize('NFD').replace(/\p{M}/gu, '')

function renderHistory() {
  const query = normalizeSearch($('history-search', HTMLInputElement).value)
  const day = $('history-day', HTMLInputElement).value
  const reply = $('history-reply', HTMLSelectElement).value
  const offers = Object.entries(view.state.recoveries).flatMap(([id, row]) => row.offers.map(offer => [id, offer] as const))
    .filter(([, offer]) => offer.at.startsWith(day) && (!reply || offer.reply === reply))
    .filter(([id, offer]) => !query || [id, offer.paciente_id, replies[offer.reply]].some(value => normalizeSearch(value).includes(query)))
    .sort((a, b) => b[1].at.localeCompare(a[1].at))
  const rows = reportPage('history', offers, '0 ofertas')
  const empty = query || day || reply ? 'No hay ofertas que coincidan con los filtros.' : 'Todavía no hay ofertas.'
  $('offer-history').innerHTML = rows.map(([id, row]) =>
    `<tr><td>${esc(id)}</td><td>${esc(row.paciente_id)}</td><td>${esc(asDateTime(row.at))}</td><td>${replies[row.reply]}</td>
    <td>${row.respondedAt ? esc(asDateTime(row.respondedAt)) : '—'}</td></tr>`).join('')
    || `<tr><td colspan="5" class="empty">${empty}</td></tr>`
}

for (const [reply, label] of Object.entries(replies)) $('history-reply', HTMLSelectElement).add(new Option(label, reply))

for (const name of ['reminders', 'history'] as const) {
  const draw = name === 'reminders' ? renderReminders : renderHistory
  $(name + '-prev').addEventListener('click', () => { reportPages[name]--; draw() })
  $(name + '-next').addEventListener('click', () => { reportPages[name]++; draw() })
  $(name + '-filters').addEventListener('input', () => {
    reportPages[name] = 0
    if (view) draw()
  })
  $(name + '-clear').addEventListener('click', () => {
    clearFields(name)
    resetReportPage(name)
    if (view) draw()
  })
}
