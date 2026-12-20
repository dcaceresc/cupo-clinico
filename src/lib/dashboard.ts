import type { AgendaAction, DemoData, NextStatus, Reply, Status } from './agenda-types.ts'
import type { AgendaResponse, AgendaResult, AgendaView, Group } from './agenda-query.ts'
import Swal from 'sweetalert2'
import { agendaReader, normalizePatientCode, parseQuery } from './agenda-query.ts'
import { offlineSession } from './offline-session.ts'
import { automaticCloseTime, earliestAction, initialState, manualAbsenceStart, reference, routes, simulatedTime, statusLabels, waitingOrder } from './agenda.ts'

type ViewName = 'agenda' | 'waiting' | 'report'
type ReportName = 'history' | 'reminders'
type FilterName = 'agenda' | 'waiting' | ReportName
type Control = HTMLInputElement | HTMLSelectElement | HTMLButtonElement

function $(id: string): HTMLElement
function $<T extends HTMLElement>(id: string, type: new () => T): T
function $(id: string, type = HTMLElement) {
  const element = document.getElementById(id)
  if (!(element instanceof type)) throw new Error(`Missing or invalid element: ${id}`)
  return element
}

function buttonTemplate(action: string) {
  const button = $('btn-' + action, HTMLTemplateElement).content.firstElementChild
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing button template: ${action}`)
  return button
}

function setTooltip(button: HTMLElement, label: string) {
  button.setAttribute('aria-label', label)
  button.querySelector('.btn-tooltip')!.textContent = label
}

function actionButton(action: NextStatus | 'detail' | 'offers', attributes: Record<string, string> = {}) {
  const button = buttonTemplate(action).cloneNode(true) as HTMLButtonElement
  for (const [name, value] of Object.entries(attributes)) button.setAttribute(name, value)
  return button.outerHTML
}

const themeToggle = $('theme-toggle')

function applyTheme(dark: boolean) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  themeToggle.setAttribute('aria-pressed', String(dark))
  setTooltip(themeToggle, dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro')
}

applyTheme(document.documentElement.dataset.theme === 'dark')
themeToggle.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme !== 'dark')
  try {
    localStorage.setItem('cupo-clinico-theme', document.documentElement.dataset.theme!)
  } catch { /* El tema seleccionado sigue activo en esta página. */ }
})

const offline = location.protocol === 'file:'
$('api-docs-link').hidden = offline
const storageKey = offline ? 'cupo-clinico-offline-v2' : 'cupo-clinico-workspace-v2'
const replies = { pending: 'Pendiente', accepted: 'Aceptó', rejected: 'Rechazó', unanswered: 'No contestó', unavailable: 'Descartada' }
let workspace: string | undefined
let version = 0
let busy = false
let loading: Promise<void> = Promise.resolve()

function createLocalSession() {
  const data: DemoData = JSON.parse($('offline-data').textContent)
  return { ...offlineSession(data, storageKey, availableStorage(), navigator.locks), snapshot: agendaReader(data) }
}

let view: AgendaView
let requestId = 0
const pageSize = 7
const icon = (name: string) => $('icon-' + name).innerHTML
const esc = (value: unknown) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!)
const pill = (status: Status) => `<span class="pill ${esc(status)}"><i></i>${esc(statusLabels[status])}</span>`
const asDate = (date: string) => date.slice(0, 10).split('-').reverse().join('/')
const asDateTime = (date: string) => `${asDate(date)} ${date.slice(11, 16)}`
const localSession = offline ? createLocalSession() : null
let state = localSession?.initial ?? restore()
let serverOrigin = 0
// El contador solo extrapola la hora recibida. Las acciones se resuelven en el servidor.
const clockNow = () => offline ? Date.now() : serverOrigin + performance.now()
const clockTime = () => simulatedTime(state.clock, clockNow())
let appointmentGroup: Group = 'scheduled'
let showingSlots = false
const offerDialog = $('offer-dialog', HTMLDialogElement)
const dayInput = $('agenda-day', HTMLInputElement)
const simulatedDay = () => clockTime().slice(0, 10)
let selectedDay: string

function setDay(day = simulatedDay()) {
  selectedDay = day
  dayInput.value = day
  $('previous-day', HTMLButtonElement).disabled = day === dayInput.min
  $('next-day', HTMLButtonElement).disabled = day === dayInput.max
}

setDay()

function params(day = selectedDay) {
  const query = new URLSearchParams({
    group: appointmentGroup, page: String(day === selectedDay ? page + 1 : 1), limit: String(pageSize),
    desde: day, hasta: day,
  })
  if (workspace) query.set('workspace', workspace)
  for (const id of ['specialty', 'professional', 'box', 'patient-search']) {
    const field = id === 'patient-search' ? $(id, HTMLInputElement) : $(id, HTMLSelectElement)
    if (field.value) query.set(id === 'patient-search' ? 'patient' : id, field.value)
  }
  return query
}

let page = 0
let waitingPage = 0
let focusedAppointment: AgendaView['state']['agenda'][number] | undefined

function availableStorage() {
  try {
    return localStorage
  } catch {
    return null
  }
}

function restore() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (typeof saved === 'string') workspace = saved
  } catch {
    // Sin almacenamiento la sesión permanece en memoria.
  }
  return initialState({ agenda: [], lista_espera: [] })
}

function saveWorkspace() {
  try {
    if (workspace) {
      localStorage.setItem(storageKey, JSON.stringify(workspace))
      rememberWorkspace(workspace)
    } else localStorage.removeItem(storageKey)
  } catch {
    // La sesión permanece en memoria mientras la página siga abierta.
  }
}

function announce(message: string) {
  $('announcement').textContent = message
}

function change(message: string) {
  render()
  announce(message)
}

const archiveKey = 'cupo-clinico-archives-v2'
function archives(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(archiveKey) ?? 'null') || {}
  } catch {
    return {}
  }
}

function rememberWorkspace(id: string) {
  const saved = archives()
  if (!saved[id]) {
    saved[id] = new Date().toLocaleString('es-CL')
    localStorage.setItem(archiveKey, JSON.stringify(saved))
  }
}

function feedback(message = '') {
  $('api-feedback').hidden = !message
  $('api-feedback').textContent = message
}

function receive(payload: AgendaView | AgendaResponse) {
  view = payload
  if ('serverNow' in payload) {
    serverOrigin = payload.serverNow - performance.now()
    state = payload.state
    version = payload.version
    workspace = payload.workspace
  }
  if (payload.appointment && payload.appointment.cita_id === focusedAppointment?.cita_id) {
    focusedAppointment = payload.appointment
  }
  for (const [id, values] of Object.entries(view.filters)) {
    const select = $(id, HTMLSelectElement)
    if (select.options.length === 1) {
      for (const value of values) select.add(new Option(value, value))
    }
  }
}

async function sync(): Promise<void> {
  const id = ++requestId
  feedback()
  $('rows').replaceChildren()
  $('pages-caption').textContent = 'Cargando citas…'
  $('next', HTMLButtonElement).disabled = $('prev', HTMLButtonElement).disabled = true
  try {
    const detailId = $('appointment-detail', HTMLDialogElement).open ? focusedAppointment?.cita_id : undefined
    const query = params()
    const followDay = !view || selectedDay === state.clock?.day
    if (localSession) {
      const result = await localSession.run()
      if (id !== requestId) return
      state = result.state
      receive(localSession.snapshot(state)(parseQuery(query)!, detailId))
    } else {
      if (detailId) query.set('appointment', detailId)
      const response = await fetch('/api/agenda?' + query)
      const payload: AgendaResult = await response.json()
      if (id !== requestId) return
      if (response.status === 404 && workspace) {
        workspace = undefined
        saveWorkspace()
        return sync()
      }
      if ('message' in payload) throw new Error(payload.message)
      receive(payload)
    }
    // Al volver de una pestaña suspendida puede haber cambiado el día de la simulación.
    if (followDay && selectedDay !== simulatedDay()) {
      setDay()
      page = 0
      return sync()
    }
    render()
    if (detailId && $('appointment-detail', HTMLDialogElement).open) {
      if (view.appointment) renderDetail()
      else $('appointment-detail', HTMLDialogElement).close()
    }
  } catch (error) {
    if (id !== requestId) return
    $('pages-caption').textContent = 'Agenda no disponible'
    feedback(error instanceof Error && error.message || 'No se pudo cargar la agenda.')
  }
}

let searchTimer: number | undefined
function refresh() {
  clearTimeout(searchTimer)
  loading = sync()
}

async function perform(input: AgendaAction, trigger: HTMLElement, fresh = false) {
  const clockChange = ['clock', 'tick'].includes(input.action)
  if (busy || (!clockChange && $('profile', HTMLSelectElement).value !== 'secretaria')) return false
  busy = true
  const controls = trigger.closest('dialog')?.querySelectorAll<Control>('button:enabled, input:enabled, select:enabled') ?? []
  trigger.setAttribute('aria-busy', 'true')
  controls.forEach(control => { control.disabled = true })
  $('profile', HTMLSelectElement).disabled = true
  feedback()
  try {
    await loading
    const day = input.action === 'clock' ? input.at.slice(0, 10) : undefined
    const query = params(day)
    if (localSession) {
      const result = await localSession.run(input, fresh)
      if (!result.accepted) {
        await sync()
        if (result.conflict) feedback('La agenda cambió en otra pestaña. Revisa el estado actualizado.')
        return false
      }
      requestId++
      state = result.state
      receive(localSession.snapshot(state)(parseQuery(query)!, input.id))
      return true
    }
    if (fresh) query.delete('workspace')
    const response = await fetch('/api/agenda?' + query, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, version: fresh ? 0 : version }),
    })
    const payload: AgendaResult = await response.json()
    if (response.status === 409 || response.status === 422) await sync()
    if ('message' in payload) throw new Error(payload.message)
    const filtersChanged = !fresh && query.toString() !== params(day).toString()
    requestId++
    const newSession = workspace !== payload.workspace
    receive(payload)
    if (newSession) saveWorkspace()
    if (filtersChanged) await sync()
    return true
  } catch (error) {
    feedback(error instanceof Error && error.message || 'No se pudo guardar el cambio.')
    return false
  } finally {
    trigger.removeAttribute('aria-busy')
    controls.forEach(control => { control.disabled = false })
    busy = false
    $('profile', HTMLSelectElement).disabled = false
    displayTime()
  }
}

function renderPagination(prefix: string, index: number, total: number, empty: string) {
  const first = index * pageSize
  $(prefix + 'pages-caption').textContent = total ? `${first + 1}–${Math.min(first + pageSize, total)} de ${total}` : empty
  $(prefix + 'prev', HTMLButtonElement).disabled = first === 0
  $(prefix + 'next', HTMLButtonElement).disabled = first + pageSize >= total
}

function renderAgenda() {
  const { counts, page: current, total } = view.pagination
  page = current - 1
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-group]')) {
    button.querySelector('span')!.textContent = String(counts[button.dataset.group as Group])
  }
  $('rows').innerHTML = view.state.agenda.map((row) => `
    <tr><td class="whitespace-nowrap font-bold tabular-nums">${esc(row.fecha_hora.slice(11))}<small>${asDate(esc(row.fecha_hora))} · ${esc(row.duracion_min)} min</small></td>
    <td><strong>${esc(row.paciente_id)}</strong>
      ${row.risk ? '<span class="risk-mark">Riesgo de inasistencia</span>' : ''}</td>
    <td>${esc(row.especialidad)}</td>
    <td><strong>${esc(row.profesional_id)}</strong><small>Box ${esc(row.box)}</small></td><td>${pill(row.estado)}</td>
    <td>${actionButton('detail', { 'data-appointment': row.cita_id, 'aria-label': 'Ver detalle de la cita ' + row.cita_id })}</td></tr>
  `).join('') || '<tr><td colspan="6" class="empty">Sin citas para este filtro.</td></tr>'
  renderPagination('', page, total, '0 citas')
}

function openOffer(id: string) {
  offerDialog.dataset.slotId = id
  $('offer-feedback').textContent = ''
  $('slot-outcome').hidden = true
  renderOffers()
  offerDialog.showModal()
}

function renderOffers() {
  const id = offerDialog.dataset.slotId
  if (!id) return
  const appointment = view.slots.find(row => row.cita_id === id)
  if (!appointment) {
    if (offerDialog.open) offerDialog.close()
    return
  }
  const finalOffer = state.recoveries[id].offers.at(-1)!
  const body = `<div class="callout" role="status">
      <strong>Oferta en curso · ${esc(finalOffer.paciente_id)}</strong>
      <p>Prioridad ${esc(finalOffer.priority.toLowerCase())} · Ingreso ${asDate(esc(finalOffer.entered))}</p></div>
      ${clockCaption}
      <div class="reply-actions">${$('reply-buttons').innerHTML}</div>`
  $('offers').innerHTML = `
    <div class="flex items-center gap-3 py-4"><span class="metric-icon">${icon('clock')}</span><div><strong>${asDate(appointment.fecha_hora)} · ${esc(appointment.fecha_hora.slice(11))} · ${esc(appointment.especialidad)}</strong><small>${esc(id)} · Box ${esc(appointment.box)} · ${esc(appointment.duracion_min)} min</small></div></div>
    ${body}`
  displayTime()
}

function selectSlots(active: boolean) {
  showingSlots = active
  $('available-slots').hidden = !active
  $('appointments').hidden = active
  $('patient-filter').hidden = active
  $('slots-tab').setAttribute('aria-pressed', String(active))
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-group]')) {
    button.setAttribute('aria-pressed', String(!active && button.dataset.group === appointmentGroup))
  }
}

function updateSlots() {
  const slots = view.slots
  $('slots-tab').hidden = slots.length === 0
  $('pending-count').textContent = String(slots.length)
  selectSlots(showingSlots && slots.length > 0)
  $('slot-rows').innerHTML = slots.map(row => {
    const offer = state.recoveries[row.cita_id].offers.at(-1)!
    return `<tr>
      <td class="font-bold tabular-nums">${esc(row.fecha_hora.slice(11))}<small>${asDate(row.fecha_hora)} · ${esc(row.duracion_min)} min</small></td>
      <td><strong>${esc(row.especialidad)}</strong><small>${esc(row.cita_id)}</small></td>
      <td>${esc(row.profesional_id)}<small>Box ${esc(row.box)}</small></td>
      <td><strong>${esc(offer.paciente_id)}</strong><small>Prioridad ${esc(offer.priority)}</small></td>
      <td>${actionButton('offers', { 'data-slot': row.cita_id })}</td>
    </tr>`
  }).join('')
}

$('slots-tab').addEventListener('click', () => selectSlots(true))
$('slot-rows').addEventListener('click', event => {
  const button = event.target instanceof Element && event.target.closest<HTMLButtonElement>('[data-slot]')
  if (button && button.dataset.slot) openOffer(button.dataset.slot)
})
function deferOffer() {
  if (busy) return
  offerDialog.close()
  $('slots-tab').focus()
  announce('Oferta pendiente en Cupos disponibles.')
}
$('close-offer').addEventListener('click', deferOffer)
$('cancel-offer').addEventListener('click', deferOffer)
offerDialog.addEventListener('cancel', event => {
  event.preventDefault()
  deferOffer()
})

let noticeTimer: number | undefined
function showOutcome(message: string, success = false) {
  const notice = $('slot-outcome')
  clearTimeout(noticeTimer)
  notice.textContent = message
  notice.className = 'callout mb-4 ' + (success ? 'success' : 'late')
  notice.hidden = false
  noticeTimer = window.setTimeout(() => { notice.hidden = true }, 5000)
}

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

function renderReport() {
  const specialty = $('reminders-specialty', HTMLSelectElement)
  if (specialty.options.length === 1) {
    for (const value of view.filters.specialty) specialty.add(new Option(value, value))
  }
  const recoveries = Object.values(state.recoveries)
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
  const offers = Object.entries(state.recoveries).flatMap(([id, row]) => row.offers.map(offer => [id, offer] as const))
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

function clearFilters(name: FilterName) {
  for (const field of $(name + '-filters').querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) field.value = ''
  if (name === 'agenda') page = 0
  else if (name === 'waiting') waitingPage = 0
  else reportPages[name] = 0
}

for (const name of ['reminders', 'history'] as const) {
  const draw = name === 'reminders' ? renderReminders : renderHistory
  $(name + '-prev').addEventListener('click', () => { reportPages[name]--; draw() })
  $(name + '-next').addEventListener('click', () => { reportPages[name]++; draw() })
  $(name + '-filters').addEventListener('input', () => {
    reportPages[name] = 0
    if (view) draw()
  })
  $(name + '-clear').addEventListener('click', () => {
    clearFilters(name)
    if (view) draw()
  })
}

function render() {
  if (!view) return
  $('simulation-clock', HTMLButtonElement).disabled = false
  displayTime()
  renderAgenda()
  updateSlots()
  if (offerDialog.open) renderOffers()
  renderReport()
  renderWaiting()
}

function renderWaiting() {
  if (!view) return
  const center = $('center', HTMLSelectElement).value
  const patient = normalizePatientCode($('waiting-search', HTMLInputElement).value)
  const rows = state.waiting.filter(row =>
    (!center || row.centro_id === center) &&
    (!patient || normalizePatientCode(row.paciente_id).includes(patient))
  ).sort(waitingOrder)
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1)
  waitingPage = Math.min(waitingPage, lastPage)
  const first = waitingPage * pageSize
  renderPagination('waiting-', waitingPage, rows.length, '0 pacientes')
  $('waiting-rows').innerHTML = rows.slice(first, first + pageSize).map((row) => `
    <tr>
      <td class="whitespace-nowrap font-bold tabular-nums"><span class="block text-xs font-normal text-muted md:hidden">Ingreso</span>${asDate(esc(row.fecha_ingreso))}</td>
      <td><strong>${esc(row.paciente_id)}</strong></td>
      <td>${esc(row.especialidad)}</td>
      <td>${esc(row.centro_id)}</td>
      <td><span class="pill priority-${esc(row.prioridad.toLowerCase())}"><i></i>${esc(row.prioridad)}</span></td>
    </tr>
  `).join('')
      || '<tr><td colspan="5" class="empty">No hay pacientes en espera que coincidan con los filtros.</td></tr>'
}

function selectView(view: ViewName) {
  $('slot-outcome').hidden = true
  const info = {
    agenda: ['Agenda', 'Agenda médica', 'Gestiona citas y recupera cupos para pacientes en lista de espera.'],
    waiting: ['Lista de espera', 'Lista de espera', 'Pacientes ordenados por prioridad clínica y, a igual prioridad, por fecha de ingreso.'],
    report: ['Panel de jefatura', 'Panel de jefatura', 'Revisa la recuperación de cupos, los recordatorios y el historial de ofertas.'],
  }
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button) => {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
    $(`${button.dataset.view}-view`).hidden = button.dataset.view !== view
  })
  ;['breadcrumb', 'title', 'subtitle'].forEach((id, index) => $(id).textContent = info[view][index])

}

const clockCaption = '<p class="callout mt-4">Hora simulada · <time class="font-bold tabular-nums" data-clock></time></p>'
const currentMinute = () => clockTime().slice(0, 16)

function displayTime() {
  const time = clockTime()
  for (const element of document.querySelectorAll('[data-clock]')) {
    element.textContent = asDate(time) + ' ' + time.slice(11)
  }
  if (busy) return
  const buttons = $('detail').querySelectorAll<HTMLButtonElement>('[data-status]')
  if (!buttons.length || !focusedAppointment) return
  const minimum = earliestAction(state, focusedAppointment)
  const absenceStart = manualAbsenceStart(focusedAppointment)
  const closeAt = automaticCloseTime(focusedAppointment)
  for (const button of buttons) {
    const status = button.dataset.status
    button.disabled = time < minimum || (status === 'no_asistio' && time < absenceStart)
      || (closeAt !== null && time >= closeAt)
    const label = buttonTemplate(status!).querySelector('.btn-label')!.textContent
    const limit = status === 'no_asistio' ? absenceStart : minimum
    button.querySelector('.btn-label')!.textContent = time < limit ? `${label} desde ${asDateTime(limit)}` : label
  }
}

function renderDetail(feedback = '') {
  const row = focusedAppointment
  if (!row) return
  const date = row.fecha_hora
  const statuses = routes[row.estado] || []
  const flags = row.risk ? '<p class="callout late"><strong>Riesgo de inasistencia</strong><br>Dos o más faltas en los últimos 90 días.</p>' : ''
  $('detail').innerHTML = `<div class="detail-body p-6"><p class="eyebrow">${esc(row.cita_id)} · ${esc(row.centro_id)}</p><h3>${esc(row.especialidad)}</h3><p>${asDate(esc(date))} · ${esc(date.slice(11))} · Box ${esc(row.box)} · ${esc(row.paciente_id)}</p>
    ${pill(row.estado)}${flags}
    ${statuses.length ? clockCaption : ''}
    ${statuses.length ? `<div class="detail-actions">${statuses.map(status => actionButton(status)).join('')}</div>` : ''}
    <p class="feedback" role="status">${esc(feedback)}</p></div>`
  displayTime()
}

$('appointment-detail', HTMLDialogElement).addEventListener('cancel', event => {
  if (busy) event.preventDefault()
})

document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button) => button.addEventListener('click', () => selectView(button.dataset.view as ViewName)))
$('patient-search', HTMLInputElement).addEventListener('input', () => {
  page = 0
  clearTimeout(searchTimer)
  searchTimer = window.setTimeout(refresh, 200)
})
document.querySelectorAll<HTMLButtonElement>('[data-group]').forEach((button) => button.addEventListener('click', () => {
  appointmentGroup = button.dataset.group as Group
  selectSlots(false)
  page = 0
  refresh()
}))

function showDay(day: string) {
  setDay(day)
  page = 0
  refresh()
}

function changeDay() {
  if (!dayInput.validity.valid) {
    dayInput.value = selectedDay
    return
  }
  if (dayInput.value !== selectedDay) showDay(dayInput.value)
}

dayInput.addEventListener('change', changeDay)
dayInput.addEventListener('blur', changeDay)
$('previous-day', HTMLButtonElement).addEventListener('click', () => {
  dayInput.stepDown()
  changeDay()
})
$('next-day', HTMLButtonElement).addEventListener('click', () => {
  dayInput.stepUp()
  changeDay()
})
$('today').addEventListener('click', () => showDay(simulatedDay()))
for (const id of ['specialty', 'professional', 'box']) $(id).addEventListener('change', () => { page = 0; refresh() })
$('agenda-clear').addEventListener('click', () => {
  clearFilters('agenda')
  refresh()
})
$('waiting-clear').addEventListener('click', () => {
  clearFilters('waiting')
  renderWaiting()
})
$('next', HTMLButtonElement).addEventListener('click', () => { page++; refresh() })
$('prev', HTMLButtonElement).addEventListener('click', () => { page--; refresh() })
$('waiting-next').addEventListener('click', () => { waitingPage++; renderWaiting() })
$('waiting-prev').addEventListener('click', () => { waitingPage--; renderWaiting() })
function filterWaiting() {
  waitingPage = 0
  renderWaiting()
}
$('center', HTMLSelectElement).addEventListener('change', filterWaiting)
$('waiting-search', HTMLInputElement).addEventListener('input', filterWaiting)
function selectProfile() {
  const isManager = $('profile', HTMLSelectElement).value === 'jefa'
  $('area').textContent = isManager ? 'Jefatura' : 'Admisión'
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    button.hidden = (button.dataset.view === 'report') !== isManager
  }
  selectView(isManager ? 'report' : 'agenda')
}

$('profile', HTMLSelectElement).addEventListener('change', selectProfile)
$('reset-demo').addEventListener('click', async () => {
  if (busy) return
  const confirmButton = buttonTemplate('session')
  const cancelButton = buttonTemplate('cancel')
  const { isConfirmed } = await Swal.fire({
    title: '¿Reiniciar la demo?',
    text: 'Se restaurará la agenda original y el reloj comenzará a correr el 16 de diciembre a las 12:00. Se limpiarán los filtros y el historial visible de ofertas.',
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    showCancelButton: true,
    cancelButtonText: cancelButton.innerHTML,
    confirmButtonText: confirmButton.innerHTML,
    focusCancel: true,
    reverseButtons: true,
    buttonsStyling: false,
    customClass: {
      popup: 'session-dialog',
      confirmButton: confirmButton.className,
      cancelButton: cancelButton.className,
    },
  })
  if (!isConfirmed) return
  const started = await perform({ action: 'clock', at: reference }, $('reset-demo'), true)
  if (!started) return
  resetNavigation()
  refresh()
  announce('Demo reiniciada.')
})

function resetNavigation() {
  appointmentGroup = 'scheduled'
  setDay()
  for (const name of ['agenda', 'waiting', 'history', 'reminders'] as const) clearFilters(name)
  selectProfile()
}
$('rows').addEventListener('click', (event) => {
  const button = event.target instanceof Element && event.target.closest<HTMLButtonElement>('[data-appointment]')
  if (!button) return
  focusedAppointment = view.state.agenda.find(row => row.cita_id === button.dataset.appointment)
  renderDetail()
  $('appointment-detail', HTMLDialogElement).showModal()
})
$('detail').addEventListener('click', async (event) => {
  const trigger = event.target instanceof Element && event.target.closest<HTMLButtonElement>('[data-status]')
  if (!trigger) return
  const status = trigger.dataset.status as NextStatus | undefined
  if (!status || busy) return
  const row = focusedAppointment
  if (!row) return
  const changed = await perform({ action: 'transition', id: row.cita_id, status }, trigger)
  if (!changed) {
    $('detail').querySelector('.feedback')!.textContent = $('api-feedback').textContent || 'El estado de la cita o el horario no permite este cambio.'
    return
  }
  change('Cita actualizada.')
  if (status === 'cancelada') {
    $('appointment-detail', HTMLDialogElement).close()
    const recovery = state.recoveries[row.cita_id]
    if (recovery.status !== 'open') {
      showOutcome(recovery.status === 'late'
        ? 'Cancelación tardía. Quedaba menos de una hora y el cupo no se liberó.'
        : 'Cupo sin reasignar. No quedan pacientes elegibles.')
      return
    }
    openOffer(row.cita_id)
    return
  }
  renderDetail('Cita actualizada.')
})
$('offers').addEventListener('click', async (event) => {
  const trigger = event.target instanceof Element && event.target.closest<HTMLButtonElement>('[data-reply]')
  if (!trigger) return
  const reply = trigger.dataset.reply as Reply | undefined
  if (!reply || busy) return
  const id = offerDialog.dataset.slotId
  if (!id) return
  $('offer-feedback').textContent = ''
  const changed = await perform({ action: 'respond', id, reply }, trigger)
  if (!changed) {
    $('offer-feedback').textContent = $('api-feedback').textContent || 'No se pudo registrar la respuesta. Revisa la hora de la oferta.'
    return
  }
  const latest = state.events[0]
  change(`${latest.label}. ${latest.detail}`)
  const recovery = state.recoveries[id]
  if (recovery.status === 'assigned') {
    showOutcome(`Cupo recuperado. Cita confirmada para ${recovery.offers.at(-1)!.paciente_id}.`, true)
  } else if (recovery.status === 'exhausted') {
    showOutcome(`Cupo sin reasignar. ${latest.detail}`)
  }
  if (offerDialog.open) $('offers-title').focus()
  else if (view.slots.length) $('slots-tab').focus({ preventScroll: true })
  else $('patient-search', HTMLInputElement).focus({ preventScroll: true })
})
const clockDialog = $('clock-dialog', HTMLDialogElement)
const clockValue = () => $('clock-day', HTMLSelectElement).value + ' ' + $('clock-time', HTMLInputElement).value

function updateClockForm() {
  const at = clockValue()
  const current = currentMinute()
  const hasSession = state.clock || state.events.length
  const rewind = Boolean(hasSession && at < current) || state.events.some(item => item.at.slice(0, 16) > at)
  $('clock-rewind').hidden = !rewind
  $('clock-confirm', HTMLInputElement).required = rewind
  $('clock-forward').hidden = !rewind && (!view.nextCloseAt || at < view.nextCloseAt)
  return rewind
}

$('simulation-clock', HTMLButtonElement).addEventListener('click', () => {
  if (busy) return
  const at = currentMinute()
  $('clock-day', HTMLSelectElement).value = at.slice(0, 10)
  $('clock-time', HTMLInputElement).value = at.slice(11)
  $('clock-confirm', HTMLInputElement).checked = false
  $('clock-feedback').textContent = ''
  updateClockForm()
  clockDialog.showModal()
})
$('clock-form').addEventListener('input', event => {
  if (event.target !== $('clock-confirm', HTMLInputElement)) $('clock-confirm', HTMLInputElement).checked = false
  updateClockForm()
})
$('clock-cancel').addEventListener('click', () => clockDialog.close())
clockDialog.addEventListener('cancel', event => {
  if (busy) event.preventDefault()
})
$('clock-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (busy) return
  const fresh = updateClockForm()
  if (fresh && !$('clock-confirm', HTMLInputElement).reportValidity()) return
  const changed = await perform({ action: 'clock', at: clockValue() }, $('clock-apply'), fresh)
  if (!changed) {
    $('clock-feedback').textContent = $('api-feedback').textContent || 'No se pudo ajustar el reloj.'
    return
  }
  clockDialog.close()
  setDay()
  if (fresh) {
    resetNavigation()
    refresh()
    announce('Reloj actualizado.')
  } else change('Reloj actualizado.')
})

let retryAfter = 0
async function tick() {
  if (!state.clock) return
  displayTime()
  if (busy || !view || Date.now() < retryAfter) return
  const at = currentMinute()
  const closing = view.nextCloseAt && view.nextCloseAt <= at
  if (!closing && at.startsWith(state.clock.day ?? state.clock.at.slice(0, 10)) && !view.slots.some(row => row.fecha_hora <= at)) return
  const expiringOffer = offerDialog.open && view.slots.some(row => row.cita_id === offerDialog.dataset.slotId && row.fecha_hora <= at)
  const followDay = selectedDay === state.clock.day && !at.startsWith(selectedDay)
  const detailOpen = $('appointment-detail', HTMLDialogElement).open
  const id = detailOpen ? focusedAppointment?.cita_id : undefined
  if (await perform({ action: 'tick', id }, $('simulation-clock', HTMLButtonElement))) {
    change('Agenda actualizada según la hora simulada.')
    if (followDay && selectedDay !== simulatedDay()) showDay(simulatedDay())
    if (expiringOffer) showOutcome('La oferta venció al comenzar la cita.')
    if (detailOpen && $('appointment-detail', HTMLDialogElement).open) renderDetail()
  } else retryAfter = Date.now() + 10_000
}

function scheduleTick() {
  const elapsed = state.clock ? Math.max(0, clockNow() - state.clock.startedAt) : 0
  setTimeout(() => {
    tick()
    scheduleTick()
  }, 1000 - elapsed % 1000)
}

selectProfile()
refresh()
loading.then(tick)
scheduleTick()
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !busy && (offline || workspace)) refresh()
})

if (offline) window.addEventListener('storage', event => {
  if (event.key === storageKey && !busy) refresh()
})
