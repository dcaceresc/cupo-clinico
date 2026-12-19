import Swal from 'sweetalert2'
import { agendaReader, normalizePatientCode, parseQuery } from './agenda-query.mjs'
import { absenceTime, reference, initialState, earliestAction, respond, routes, stamp, statusLabels, transition, waitingOrder } from './agenda.mjs'

const $ = (id) => document.getElementById(id)
function setTooltip(button, label) {
  button.setAttribute('aria-label', label)
  button.querySelector('.btn-tooltip').textContent = label
}

function actionButton(action, attributes = {}, label) {
  const button = $('btn-' + action).content.firstElementChild.cloneNode(true)
  for (const [name, value] of Object.entries(attributes)) button.setAttribute(name, value)
  if (label) button.querySelector('.btn-label').textContent = label
  return button.outerHTML
}

const themeToggle = $('theme-toggle')

function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  themeToggle.setAttribute('aria-pressed', String(dark))
  setTooltip(themeToggle, dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro')
}

applyTheme(document.documentElement.dataset.theme === 'dark')
themeToggle.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme !== 'dark')
  try {
    localStorage.setItem('cupo-clinico-theme', document.documentElement.dataset.theme)
  } catch { /* El tema seleccionado sigue activo en esta página. */ }
})

const offline = location.protocol === 'file:'
$('api-docs-link').hidden = offline
const storageKey = offline ? 'cupo-clinico-offline-v2' : 'cupo-clinico-workspace-v2'
const replies = { pending: 'Pendiente', accepted: 'Aceptó', rejected: 'Rechazó', unanswered: 'No contestó', unavailable: 'Descartada' }
let workspace
let version = 0
let busy = false
let loading
const data = offline ? JSON.parse($('offline-data').textContent) : { agenda: [], lista_espera: [] }
const snapshot = offline && agendaReader(data)
let view
let requestId = 0
const pageSize = 7
const icon = (name) => $('icon-' + name).innerHTML
const esc = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character])
const pill = (status) => `<span class="pill ${esc(status)}"><i></i>${esc(statusLabels[status])}</span>`
const asDate = (date) => date.slice(0, 10).split('-').reverse().join('/')
let state = restore()
const dateFrom = $('date-from')
const dateTo = $('date-to')
let appointmentGroup = 'scheduled'
let showingSlots = false
const offerDialog = $('offer-dialog')
const daySelect = $('agenda-day')
const days = Array.from(daySelect.options, option => option.value).filter(day => day && day !== 'all')
function setDay(day = reference.slice(0, 10)) {
  dateFrom.value = dateTo.value = day
  updateDayControls()
}

function updateDayControls() {
  const from = dateFrom.value
  const to = dateTo.value
  daySelect.value = !from && !to ? 'all' : from === to && days.includes(from) ? from : ''
  $('previous-day').disabled = !days.some(day => day < (from || to))
  $('next-day').disabled = !days.some(day => day > (to || from))
  $('reset-dates').disabled = !from && !to
}
setDay()

function params() {
  const query = new URLSearchParams({ group: appointmentGroup, page: page + 1, limit: pageSize })
  if (dateFrom.value) query.set('desde', dateFrom.value)
  if (dateTo.value) query.set('hasta', dateTo.value)
  if (workspace) query.set('workspace', workspace)
  for (const id of ['specialty', 'professional', 'box', 'patient-search']) {
    if ($(id).value) query.set(id === 'patient-search' ? 'patient' : id, $(id).value)
  }
  return query
}

let page = 0
let waitingPage = 0
let focusedAppointment

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))
    if (!offline) { workspace = typeof saved === 'string' ? saved : undefined; return initialState(data) }
    if (saved && Array.isArray(saved.agenda) && Array.isArray(saved.waiting) && Array.isArray(saved.events)
      && saved.recoveries && typeof saved.recoveries === 'object') return saved
  } catch {
    // La demo también funciona sin almacenamiento del navegador.
  }
  return initialState(data)
}

function save() {
  try {
    if (workspace || offline) {
      localStorage.setItem(storageKey, JSON.stringify(offline ? state : workspace))
      if (workspace) rememberWorkspace(workspace)
    }
    else localStorage.removeItem(storageKey)
  } catch {
    // Los cambios permanecen en memoria mientras la página siga abierta.
  }
}

function announce(message) {
  $('announcement').textContent = message
}

function change(message) {
  save()
  render()
  announce(message)
}

const archiveKey = 'cupo-clinico-archives-v2'
function archives() {
  try {
    return JSON.parse(localStorage.getItem(archiveKey)) || {}
  } catch {
    return {}
  }
}

function rememberWorkspace(id) {
  const saved = archives()
  if (!saved[id]) {
    saved[id] = new Date().toLocaleString('es-CL')
    localStorage.setItem(archiveKey, JSON.stringify(saved))
  }
}

function renderWorkspaces() {
  const select = $('history-session')
  const saved = archives()
  select.replaceChildren(new Option('Sesión actual', workspace || ''))
  for (const [id, date] of Object.entries(saved).reverse()) {
    if (id !== workspace) select.add(new Option(`Sesión del ${date} · ${id.slice(0, 6)}`, id))
  }
  if (offline) {
    const prefix = storageKey + '-archive-'
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index)
        if (key.startsWith(prefix)) select.add(new Option('Sesión local · ' + new Date(Number(key.slice(prefix.length))).toLocaleString('es-CL'), key))
      }
    } catch { /* El almacenamiento local puede estar deshabilitado. */ }
  }
}

function feedback(message = '') {
  $('api-feedback').hidden = !message
  $('api-feedback').textContent = message
}

function receive(payload) {
  view = payload
  if (!offline) {
    state = payload.state
    version = payload.version
    workspace = payload.workspace
  }
  if (payload.appointment) focusedAppointment = payload.appointment
  for (const [id, values] of Object.entries(view.filters)) {
    if ($(id).options.length === 1) {
      for (const value of values) $(id).add(new Option(value, value))
    }
  }
}

async function sync() {
  const id = ++requestId
  feedback()
  $('rows').replaceChildren()
  $('pages-caption').textContent = 'Cargando citas…'
  $('next').disabled = $('prev').disabled = true
  try {
    if (offline) receive(snapshot(state)(parseQuery(params())))
    else {
      const response = await fetch('/api/agenda?' + params())
      const payload = await response.json()
      if (id !== requestId) return
      if (response.status === 404 && workspace) {
        workspace = undefined
        save()
        return sync()
      }
      if (!response.ok) throw new Error(payload.message)
      receive(payload)
    }
    render()
  } catch (error) {
    if (id !== requestId) return
    $('pages-caption').textContent = 'Agenda no disponible'
    feedback(error.message || 'No se pudo cargar la agenda.')
  }
}

let searchTimer
function refresh() {
  clearTimeout(searchTimer)
  loading = sync()
}

async function perform(input, trigger) {
  if (busy || $('profile').value !== 'secretaria') return false
  busy = true
  const controls = trigger.closest('dialog').querySelectorAll('button:enabled, input:enabled')
  trigger.setAttribute('aria-busy', 'true')
  controls.forEach(control => { control.disabled = true })
  $('profile').disabled = true
  feedback()
  try {
    await loading
    if (offline) {
      const changed = input.action === 'respond'
        ? respond(state, input.id, input.reply, input.at)
        : transition(state, input.id, input.status, input.at)
      if (changed) receive(snapshot(state)(parseQuery(params()), input.id))
      return changed
    }
    const query = params()
    const response = await fetch('/api/agenda?' + query, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, version }),
    })
    const payload = await response.json()
    if (response.status === 409) await sync()
    if (!response.ok) throw new Error(payload.message)
    const filtersChanged = query.toString() !== params().toString()
    requestId++
    receive(payload)
    save()
    if (filtersChanged) await sync()
    return true
  } catch (error) {
    feedback(error.message || 'No se pudo guardar el cambio.')
    return false
  } finally {
    trigger.removeAttribute('aria-busy')
    controls.forEach(control => { control.disabled = false })
    busy = false
    $('profile').disabled = false
  }
}

function renderPagination(prefix, index, total, empty) {
  const first = index * pageSize
  $(prefix + 'pages-caption').textContent = total ? `${first + 1}–${Math.min(first + pageSize, total)} de ${total}` : empty
  $(prefix + 'prev').disabled = first === 0
  $(prefix + 'next').disabled = first + pageSize >= total
}

function renderAgenda() {
  const { counts, page: current, total } = view.pagination
  page = current - 1
  for (const button of document.querySelectorAll('[data-group]')) {
    button.querySelector('span').textContent = counts[button.dataset.group]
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

function openOffer(id) {
  offerDialog.dataset.slotId = id
  $('offer-feedback').textContent = ''
  $('slot-outcome').hidden = true
  renderOffers()
  offerDialog.showModal()
}

function renderOffers() {
  const id = offerDialog.dataset.slotId
  const appointment = view.slots.find(row => row.cita_id === id)
  if (!appointment) {
    if (offerDialog.open) offerDialog.close()
    return
  }
  const recovery = state.recoveries[id]
  const finalOffer = recovery.offers.at(-1)
  const body = `<div class="callout"><strong>Oferta en curso</strong>
      <p>Oferta a ${esc(finalOffer.paciente_id)} por prioridad ${esc(finalOffer.priority.toLowerCase())} e ingreso el ${asDate(esc(finalOffer.entered))}.</p></div>
      <ol class="offer-list">${recovery.offers.map((offer) => `<li><span><strong>${esc(offer.paciente_id)}</strong><small>Prioridad ${esc(offer.priority.toLowerCase())}</small></span><span class="reply ${esc(offer.reply)}">${replies[offer.reply]}</span></li>`).join('')}</ol>
      <label class="date-field">Fecha y hora de respuesta
      <input id="reply-time" required type="datetime-local" value="${esc(finalOffer.at.replace(' ', 'T'))}" min="${esc(finalOffer.at.replace(' ', 'T'))}" max="${esc(appointment.fecha_hora.replace(' ', 'T'))}"></label>
      <div class="reply-actions">${$('reply-buttons').innerHTML}</div>`
  $('offers').innerHTML = `
    <div class="flex items-center gap-3 py-4"><span class="metric-icon">${icon('clock')}</span><div><strong>${asDate(appointment.fecha_hora)} · ${esc(appointment.fecha_hora.slice(11))} · ${esc(appointment.especialidad)}</strong><small>${esc(id)} · Box ${esc(appointment.box)} · ${esc(appointment.duracion_min)} min</small></div></div>
    ${body}`
}

function selectSlots(active) {
  showingSlots = active
  $('available-slots').hidden = !active
  $('appointments').hidden = active
  $('patient-filter').hidden = active
  $('slots-tab').setAttribute('aria-pressed', String(active))
  for (const button of document.querySelectorAll('[data-group]')) {
    button.setAttribute('aria-pressed', String(!active && button.dataset.group === appointmentGroup))
  }
}

function updateSlots() {
  const slots = view.slots
  $('slots-tab').hidden = slots.length === 0
  $('pending-count').textContent = slots.length
  selectSlots(showingSlots && slots.length > 0)
  $('slot-rows').innerHTML = slots.map(row => {
    const offer = state.recoveries[row.cita_id].offers.at(-1)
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
  const button = event.target.closest('[data-slot]')
  if (button) openOffer(button.dataset.slot)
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

let noticeTimer
function showOutcome(message, success = false) {
  const notice = $('slot-outcome')
  clearTimeout(noticeTimer)
  notice.textContent = message
  notice.className = 'callout mb-4 ' + (success ? 'success' : 'late')
  notice.hidden = false
  noticeTimer = setTimeout(() => { notice.hidden = true }, 5000)
}

function renderReport() {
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
  const { reminders } = view.report
  $('reminders').innerHTML = reminders.map((row) => `<tr><td><strong>${esc(row.paciente_id)}</strong></td><td>${esc(row.fecha_hora)}</td><td>${esc(row.especialidad)}</td><td>${row.absences}</td></tr>`).join('')
    || '<tr><td colspan="4" class="empty">Sin citas pendientes con riesgo registrado.</td></tr>'
  $('offer-history').innerHTML = offerRows(state)
}

function offerRows(record) {
  const offers = Object.entries(record.recoveries).flatMap(([id, row]) => row.offers.map((offer) => [id, offer]))
    .sort((a, b) => b[1].at.localeCompare(a[1].at))
  return offers.map(([id, row]) =>
    `<tr><td>${esc(id)}</td><td>${esc(row.paciente_id)}</td><td>${esc(row.at)}</td><td>${replies[row.reply]}</td>
    <td>${esc(row.respondedAt ?? '—')}</td></tr>`).join('')
    || '<tr><td colspan="5" class="empty">Todavía no hay ofertas.</td></tr>'
}

function render() {
  if (!view) return
  renderAgenda()
  updateSlots()
  if (offerDialog.open) renderOffers()
  renderReport()
  renderWorkspaces()
  renderWaiting()
}

function renderWaiting() {
  if (!view) return
  const center = $('center').value
  const patient = normalizePatientCode($('waiting-search').value)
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

function selectView(view) {
  $('slot-outcome').hidden = true
  const info = {
    agenda: ['Agenda', 'Agenda médica', 'Gestiona citas y recupera cupos para pacientes en lista de espera.'],
    waiting: ['Lista de espera', 'Lista de espera', 'Pacientes ordenados por prioridad clínica y, a igual prioridad, por fecha de ingreso.'],
    report: ['Panel de jefatura', 'Panel de jefatura', 'Revisa la recuperación de cupos, los recordatorios y el historial de ofertas.'],
  }
  document.querySelectorAll('[data-view]').forEach((button) => {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
    $(`${button.dataset.view}-view`).hidden = button.dataset.view !== view
  })
  ;['breadcrumb', 'title', 'subtitle'].forEach((id, index) => $(id).textContent = info[view][index])

}

function updateAbsenceAction() {
  const button = $('detail').querySelector('[data-status="no_asistio"]')
  if (!button) return
  const selected = $('action-time').value.replace('T', ' ')
  const at = absenceTime(focusedAppointment, selected)
  const label = $('btn-no_asistio').content.querySelector('.btn-label').textContent
  button.querySelector('.btn-label').textContent = at !== selected
    ? `${label} al finalizar · ${asDate(at)} ${at.slice(11)}`
    : label
}

function renderDetail(feedback = '') {
  const row = focusedAppointment
  const date = row.fecha_hora
  const actions = routes[row.estado] || []
  const flags = row.risk ? '<p class="callout late"><strong>Riesgo de inasistencia</strong><br>Dos o más faltas en los últimos 90 días.</p>' : ''
  const end = new Date(stamp(date) + row.duracion_min * 60_000).toISOString().slice(0, 16)
  const start = earliestAction(state, row).replace(' ', 'T')
  const latest = end > start ? end : start
  $('detail').innerHTML = `<div class="detail-body p-6"><p class="eyebrow">${esc(row.cita_id)} · ${esc(row.centro_id)}</p><h3>${esc(row.especialidad)}</h3><p>${asDate(esc(date))} · ${esc(date.slice(11))} · Box ${esc(row.box)} · ${esc(row.paciente_id)}</p>
    ${pill(row.estado)}${flags}
    ${actions.length ? `<label class="date-field">Fecha y hora del registro
      <input id="action-time" required type="datetime-local" value="${start}" min="${start}"></label>
      <div class="time-presets">${actionButton('time', { 'data-time': start }, 'Hora mínima')}${actionButton('time', { 'data-time': latest })}</div>` : ''}
    ${actions.length ? `<div class="detail-actions">${actions.map(status => actionButton(status)).join('')}</div>` : ''}
    <p class="feedback" role="status">${esc(feedback)}</p></div>`
  updateAbsenceAction()
}

$('detail').addEventListener('input', updateAbsenceAction)
$('appointment-detail').addEventListener('cancel', event => {
  if (busy) event.preventDefault()
})

document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => selectView(button.dataset.view)))
$('patient-search').addEventListener('input', () => {
  page = 0
  clearTimeout(searchTimer)
  searchTimer = setTimeout(refresh, 200)
})
document.querySelectorAll('[data-group]').forEach((button) => button.addEventListener('click', () => {
  appointmentGroup = button.dataset.group
  selectSlots(false)
  page = 0
  refresh()
}))
for (const field of [dateFrom, dateTo]) {
  field.addEventListener('change', () => {
    if (!field.validity.valid) {
      field.reportValidity()
      return
    }
    if (dateFrom.value && dateTo.value && dateFrom.value > dateTo.value) {
      const other = field === dateFrom ? dateTo : dateFrom
      other.value = field.value
    }
    updateDayControls()
    page = 0
    refresh()
  })
}

function showDay(day) {
  setDay(day)
  page = 0
  refresh()
}
$('previous-day').addEventListener('click', () => showDay(days.findLast(day => day < (dateFrom.value || dateTo.value))))
$('next-day').addEventListener('click', () => showDay(days.find(day => day > (dateTo.value || dateFrom.value))))
daySelect.addEventListener('change', () => showDay(daySelect.value === 'all' ? '' : daySelect.value))
$('reset-dates').addEventListener('click', () => showDay(''))
for (const id of ['specialty', 'professional', 'box']) $(id).addEventListener('change', () => { page = 0; refresh() })
$('next').addEventListener('click', () => { page++; refresh() })
$('prev').addEventListener('click', () => { page--; refresh() })
$('waiting-next').addEventListener('click', () => { waitingPage++; renderWaiting() })
$('waiting-prev').addEventListener('click', () => { waitingPage--; renderWaiting() })
function filterWaiting() {
  waitingPage = 0
  renderWaiting()
}
$('center').addEventListener('change', filterWaiting)
$('waiting-search').addEventListener('input', filterWaiting)
function selectProfile() {
  const isManager = $('profile').value === 'jefa'
  $('area').textContent = isManager ? 'Jefatura' : 'Admisión'
  $('reset-demo').hidden = isManager
  for (const button of document.querySelectorAll('[data-view]')) {
    button.hidden = (button.dataset.view === 'report') !== isManager
  }
  selectView(isManager ? 'report' : 'agenda')
}

$('profile').addEventListener('change', selectProfile)
$('reset-demo').addEventListener('click', async () => {
  if (busy) return
  const confirmButton = $('btn-session').content.firstElementChild
  const cancelButton = $('btn-cancel').content.firstElementChild
  const { isConfirmed } = await Swal.fire({
    title: '¿Reiniciar la demo?',
    text: 'La agenda volverá a su estado inicial. La jefa podrá consultar las ofertas anteriores en su panel.',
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
  await loading
  if (offline && state.events.length) {
    try {
      localStorage.setItem(storageKey + '-archive-' + Date.now(), JSON.stringify(state))
    } catch {
      feedback('No se pudo archivar esta sesión en el navegador.')
      return
    }
  }
  workspace = undefined
  version = 0
  feedback()
  state = initialState(data)
  appointmentGroup = 'scheduled'
  setDay()
  $('patient-search').value = ''
  $('waiting-search').value = ''
  page = 0
  waitingPage = 0
  for (const [id, value] of Object.entries({ specialty: '', professional: '', box: '', center: '' })) $(id).value = value
  selectView('agenda')
  save()
  refresh()
  announce('Demo reiniciada.')
})
$('rows').addEventListener('click', (event) => {
  const button = event.target.closest('[data-appointment]')
  if (!button) return
  focusedAppointment = view.state.agenda.find(row => row.cita_id === button.dataset.appointment)
  renderDetail()
  $('appointment-detail').showModal()
})
$('detail').addEventListener('click', async (event) => {
  const trigger = event.target.closest('[data-status]')
  const status = trigger?.dataset.status
  if (!status || busy) return
  const row = focusedAppointment
  const field = $('action-time')
  if (field.validity.rangeUnderflow) {
    const minimum = field.min.replace('T', ' ')
    const reason = status === 'atendida'
      ? 'La atención debe registrarse desde el inicio programado y después de la llegada o en el mismo minuto.'
      : 'El registro no puede ser anterior a la creación o al último cambio de la cita.'
    $('detail').querySelector('.feedback').textContent = `${reason} Hora mínima: ${asDate(minimum)} ${minimum.slice(11)}.`
    return
  }
  if (!field.reportValidity()) return
  const selected = field.value.replace('T', ' ')
  const at = status === 'no_asistio' ? absenceTime(row, selected) : selected
  if (status === 'no_asistio' && at <= row.fecha_hora) {
    $('detail').querySelector('.feedback').textContent =
      `La cita comienza el ${asDate(row.fecha_hora)} a las ${row.fecha_hora.slice(11)}. Selecciona una hora posterior o pulsa «Al terminar la cita».`
    return
  }
  const changed = await perform({ action: 'transition', id: row.cita_id, status, at }, trigger)
  if (!changed) {
    $('detail').querySelector('.feedback').textContent = $('api-feedback').textContent || 'El estado de la cita o el horario no permite este cambio.'
    return
  }
  change('Cita actualizada.')
  if (status === 'cancelada') {
    $('appointment-detail').close()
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
$('detail').addEventListener('click', (event) => {
  const time = event.target.closest('[data-time]')?.dataset.time
  if (time) {
    $('action-time').value = time
    updateAbsenceAction()
  }
})
$('history-session').addEventListener('change', async (event) => {
  const select = event.target
  const selected = select.value
  const history = $('offer-history')
  if (!selected || selected === workspace) {
    history.innerHTML = offerRows(state)
    return
  }
  history.innerHTML = '<tr><td colspan="5" class="empty">Cargando ofertas…</td></tr>'
  try {
    let archived
    if (offline) {
      archived = JSON.parse(localStorage.getItem(selected))
    } else {
      const response = await fetch('/api/agenda?workspace=' + encodeURIComponent(selected))
      if (!response.ok) throw new Error()
      archived = (await response.json()).state
    }
    if (select.value === selected) history.innerHTML = offerRows(archived)
  } catch {
    if (select.value === selected) history.innerHTML = '<tr><td colspan="5" class="empty">No se pudo cargar el historial de esta sesión.</td></tr>'
  }
})
$('offers').addEventListener('click', async (event) => {
  const trigger = event.target.closest('[data-reply]')
  const reply = trigger?.dataset.reply
  if (!reply || busy) return
  const time = $('reply-time')
  if (!time.reportValidity()) return
  const id = offerDialog.dataset.slotId
  $('offer-feedback').textContent = ''
  const changed = await perform({ action: 'respond', id, reply, at: time.value.replace('T', ' ') }, trigger)
  if (!changed) {
    $('offer-feedback').textContent = $('api-feedback').textContent || 'No se pudo registrar la respuesta. Revisa la hora de la oferta.'
    return
  }
  const latest = state.events[0]
  change(`${latest.label}. ${latest.detail}`)
  const recovery = state.recoveries[id]
  if (recovery.status === 'assigned') {
    showOutcome(`Cupo recuperado. Cita confirmada para ${recovery.offers.at(-1).paciente_id}.`, true)
  } else if (recovery.status === 'exhausted') {
    showOutcome(`Cupo sin reasignar. ${latest.detail}`)
  }
  if (offerDialog.open) $('offers-title').focus()
  else if (view.slots.length) $('slots-tab').focus({ preventScroll: true })
  else $('patient-search').focus({ preventScroll: true })
})
selectProfile()
refresh()
