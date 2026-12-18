import data from '../data/demo.json'
import { absenceCount, active, cancel, candidates, initialState, reference, respond, risk, routes, scenarios, stamp, statusLabels, transition, waitingOrder } from './agenda.mjs'

const $ = (id) => document.getElementById(id)
const offline = location.protocol === 'file:'
$('api-docs-link').hidden = offline
const storageKey = offline ? 'cupo-clinico-offline-v2' : 'cupo-clinico-workspace-v2'
const replies = { pending: 'Pendiente', accepted: 'Aceptó', rejected: 'Rechazó', unanswered: 'No contestó', unavailable: 'Descartada' }
let workspace
let version = 0
let busy = false
let loading
const apiURL = () => '/api/agenda' + (workspace ? '?workspace=' + encodeURIComponent(workspace) : '')
const pageSize = 7
const icon = (name) => `<svg aria-hidden="true"><use href="#${name}"></use></svg>`
const esc = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character])
const pill = (status) => `<span class="pill ${esc(status)}"><i></i>${esc(statusLabels[status])}</span>`
const asDate = (date) => date.slice(0, 10).split('-').reverse().join('/')
let state = restore()
let day = '16'
let page = 0
let focusedAppointment

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))
    if (!offline) { workspace = typeof saved === 'string' ? saved : undefined; return initialState(data) }
    if (saved && Array.isArray(saved.agenda) && Array.isArray(saved.waiting) && Array.isArray(saved.events)
      && saved.recoveries && typeof saved.recoveries === 'object') return saved
  } catch {
    // The demo also works if browser storage is unavailable.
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
    // Changes still persist in memory while this page is open.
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
    } catch { /* Local storage can be disabled. */ }
  }
}

function feedback(message = '') {
  $('api-feedback').hidden = !message
  $('api-feedback').textContent = message
}

async function sync() {
  if (offline || !workspace) return
  try {
    const response = await fetch(apiURL())
    if (response.status === 404) {
      workspace = undefined
      version = 0
      state = initialState(data)
      change('Se abrió una sesión nueva.')
      return
    }
    const payload = await response.json()
    if (!response.ok) throw new Error(payload.message)
    ;({ state, version, workspace } = payload)
    change('Agenda cargada.')
  } catch (error) {
    feedback(error.message || 'No se pudo cargar la agenda.')
  }
}

async function perform(input) {
  if (busy) return false
  busy = true
  input.actor = $('actor').value
  feedback()
  try {
    await loading
    if (offline) {
      if (input.action === 'cancel') return cancel(state, input.id, input.at, input.actor)
      if (input.action === 'respond') return respond(state, input.id, input.reply, input.at, input.actor)
      return transition(state, input.id, input.status, input.at, input.actor)
    }
    const response = await fetch(apiURL(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, version }),
    })
    const payload = await response.json()
    if (response.status === 409) await sync()
    if (!response.ok) throw new Error(payload.message)
    ;({ state, version, workspace } = payload)
    return true
  } catch (error) {
    feedback(error.message || 'No se pudo guardar el cambio.')
    return false
  } finally {
    busy = false
  }
}

const specialties = Array.from(new Set(data.agenda.map((row) => row.especialidad))).sort((a, b) => a.localeCompare(b, 'es'))
for (const specialty of specialties) $('specialty').add(new Option(specialty, specialty))
for (const [id, key] of [['professional', 'profesional_id'], ['box', 'box']]) {
  for (const value of [...new Set(data.agenda.map((row) => row[key]))].sort()) $(id).add(new Option(value, value))
}

function renderAgenda() {
  const matches = state.agenda.filter((row) => row.fecha_hora.slice(8, 10) === day
    && (!$('specialty').value || row.especialidad === $('specialty').value)
    && (!$('professional').value || row.profesional_id === $('professional').value)
    && (!$('box').value || row.box === $('box').value))
    .sort((a, b) => a.fecha_hora.localeCompare(b.fecha_hora) || a.cita_id.localeCompare(b.cita_id))
  page = Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1))
  const first = page * pageSize
  $('rows').innerHTML = matches.slice(first, first + pageSize).map((row) => `
    <tr><td class="time">${esc(row.fecha_hora.slice(11))}<small>${esc(row.duracion_min)} min</small></td>
    <td><strong>${esc(row.especialidad)}</strong><small>${esc(row.paciente_id)}
      ${risk(data.historial_asistencia, row.paciente_id) ? '<span class="risk-mark">Riesgo de inasistencia</span>' : ''}</small></td>
    <td><strong>${esc(row.profesional_id)}</strong><small>Box ${esc(row.box)}</small></td><td>${pill(row.estado)}</td>
    <td><button class="row-button" data-appointment="${esc(row.cita_id)}" type="button" aria-label="Ver cita ${esc(row.cita_id)}">${icon('chevron')}</button></td></tr>
  `).join('') || '<tr><td colspan="5" class="empty">Sin citas para este filtro.</td></tr>'
  $('count').textContent = `${matches.length} citas`
  $('pages-caption').textContent = matches.length ? `${first + 1}–${Math.min(first + pageSize, matches.length)} de ${matches.length}` : '0 citas'
  $('prev').disabled = first === 0
  $('next').disabled = first + pageSize >= matches.length
  document.querySelectorAll('[data-day]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.day === day)))
}

function renderSimulation() {
  const id = $('scenario').value
  const appointment = state.agenda.find((row) => row.cita_id === id)
  const recovery = state.recoveries[id]
  const actions = '<div class="sim-actions"><button class="primary wide" type="button" data-sim="early">Simular cancelación ' + icon('arrow') + '</button><button class="secondary-button wide" type="button" data-sim="late">Probar cancelación tardía</button></div>'
  let body
  if (!recovery && scenarios[id] && ['agendada', 'confirmada'].includes(appointment.estado)) {
    const eligible = candidates(state, appointment)
    body = `<div class="sim-callout"><strong>${eligible.length} pacientes elegibles</strong><p>La oferta se hace por prioridad y antigüedad, dentro del mismo centro y especialidad.</p></div>${actions}`
  } else if (!recovery) {
    body = '<div class="sim-callout"><strong>Cita fuera de la simulación</strong><p>Selecciona otra cita de ejemplo o reinicia la demo.</p></div>'
  } else if (recovery.status === 'late') {
    body = `<div class="sim-callout late"><strong>Cancelación tardía</strong><p>La cita se canceló a las ${esc(recovery.at.slice(11))}. Quedaba menos de una hora y el cupo no entró a la lista de ofertas.</p></div>`
  } else {
    const finalOffer = recovery.offers.at(-1)
    const titles = { open: 'Oferta en curso', assigned: 'Cupo recuperado', exhausted: 'Cupo sin reasignar' }
    const description = {
      open: `Oferta a ${esc(finalOffer?.paciente_id)} por prioridad ${esc(finalOffer?.priority.toLowerCase())} e ingreso el ${asDate(esc(finalOffer?.entered))}.`,
      assigned: `${esc(finalOffer?.paciente_id)} tiene una nueva cita confirmada en el mismo horario.`,
      exhausted: 'La lista no tiene más pacientes elegibles para este cupo.',
    }
    body = `<div class="sim-callout ${recovery.status === 'assigned' ? 'success' : ''}"><strong>${titles[recovery.status]}</strong><p>${description[recovery.status]}</p></div>
      <ol class="offer-list">${recovery.offers.map((offer) => `<li><span><strong>${esc(offer.paciente_id)}</strong><small>Prioridad ${esc(offer.priority.toLowerCase())}</small></span><span class="reply ${esc(offer.reply)}">${replies[offer.reply]}</span></li>`).join('')}</ol>
      ${recovery.status === 'open' ? `<label class="date-field">Hora simulada de respuesta
      <input id="reply-time" type="datetime-local" value="${esc(finalOffer.at.replace(' ', 'T'))}" min="${esc(finalOffer.at.replace(' ', 'T'))}" max="${esc(appointment.fecha_hora.replace(' ', 'T'))}"></label>
      <div class="sim-actions reply-actions"><button class="secondary-button" type="button" data-sim="rejected">Rechaza</button><button class="secondary-button" type="button" data-sim="unanswered">No contesta</button><button class="primary" type="button" data-sim="accepted">Acepta</button></div>` : ''}`

  }
  $('simulation').innerHTML = `
    <div class="appointment-summary"><span class="metric-icon"><svg><use href="#clock"></use></svg></span><div><strong>${esc(appointment.fecha_hora.slice(11))} · ${esc(appointment.especialidad)}</strong><small>${esc(id)} · Box ${esc(appointment.box)} · ${esc(appointment.duracion_min)} min</small></div></div>
    ${body}`
}

function updateScenarioOptions() {
  const selected = $('scenario').value
  $('scenario').replaceChildren()
  for (const id of new Set([...Object.keys(scenarios), ...Object.keys(state.recoveries)])) {
    const row = state.agenda.find((item) => item.cita_id === id)
    $('scenario').add(new Option(`${row.especialidad} · ${row.fecha_hora.slice(8, 10)} dic., ${row.fecha_hora.slice(11)}`, id))
  }
  if (Array.from($('scenario').options).some((option) => option.value === selected)) $('scenario').value = selected
}

function renderReport() {
  const recoveries = Object.values(state.recoveries)
  const metrics = [
    ['Liberados', recoveries.filter((row) => row.status !== 'late').length],
    ['Recuperados', recoveries.filter((row) => row.status === 'assigned').length],
    ['Cancelaciones tardías', recoveries.filter((row) => row.status === 'late').length],
    ['Agotados sin reasignar', recoveries.filter((row) => row.status === 'exhausted').length],
    ['Cancelaciones previas', data.agenda.filter((row) => row.estado === 'cancelada').length],
    ['Inasistencias', state.agenda.filter((row) => row.estado === 'no_asistio').length],
  ]
  $('report-metrics').innerHTML = metrics.map(([label, total]) =>
    `<div class="metric"><div><p>${label}</p><strong>${total}</strong></div></div>`).join('')
  const reminders = state.agenda.filter((row) => ['agendada', 'confirmada'].includes(row.estado) && row.fecha_hora >= reference)
    .map((row) => ({ ...row, absences: absenceCount(data.historial_asistencia, row.paciente_id) }))
    .filter((row) => row.absences >= 2).sort((a, b) => b.absences - a.absences || a.fecha_hora.localeCompare(b.fecha_hora))
  $('reminders').innerHTML = reminders.map((row) => `<tr><td><strong>${esc(row.paciente_id)}</strong></td><td>${esc(row.fecha_hora)}</td><td>${esc(row.especialidad)}</td><td>${row.absences}</td></tr>`).join('')
    || '<tr><td colspan="4" class="empty">Sin citas pendientes con riesgo registrado.</td></tr>'
  $('offer-history').innerHTML = offerRows(state)
}

function offerRows(record) {
  const offers = Object.entries(record.recoveries).flatMap(([id, row]) => row.offers.map((offer) => [id, offer]))
    .sort((a, b) => b[1].at.localeCompare(a[1].at))
  return offers.map(([id, row]) =>
    `<tr><td>${esc(id)}</td><td>${esc(row.paciente_id)}</td><td>${esc(row.at)}</td><td>${replies[row.reply]}</td>
    <td>${esc(row.respondedAt ?? '—')}</td><td>${esc(row.actor)}${row.answeredBy && row.answeredBy !== row.actor ? ' / ' + esc(row.answeredBy) : ''}</td></tr>`).join('')
    || '<tr><td colspan="6" class="empty">Todavía no hay ofertas.</td></tr>'
}

function render() {
  $('metric-scheduled').textContent = state.agenda.filter((row) => active.includes(row.estado) && row.fecha_hora >= reference).length
  $('metric-missed').textContent = state.agenda.filter((row) => row.estado === 'no_asistio').length
  $('metric-recovered').textContent = Object.values(state.recoveries).filter((row) => row.status === 'assigned').length
  renderAgenda()
  updateScenarioOptions()
  renderSimulation()
  renderReport()
  renderWorkspaces()
  $('waiting-rows').innerHTML = state.waiting.filter((row) => !$('center').value || row.centro_id === $('center').value)
    .sort(waitingOrder).map((row) => `<tr><td><strong>${esc(row.paciente_id)}</strong></td><td>${esc(row.especialidad)}</td>
      <td><span class="pill priority-${esc(row.prioridad.toLowerCase())}">${esc(row.prioridad)}</span></td><td>${asDate(esc(row.fecha_ingreso))}</td><td>${esc(row.centro_id)}</td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">Sin pacientes en espera para este centro.</td></tr>'
  $('events-list').innerHTML = eventRows(state)
}

function eventRows(record) {
  return record.events.length
    ? `<ol class="events">${record.events.map((entry) => `<li><span class="metric-icon purple">${icon('activity')}</span><div><strong>${esc(entry.label)}</strong>
      <p>${esc(entry.appointment)} · ${esc(entry.detail)} · ${esc(entry.actor)}</p></div><time>${asDate(esc(entry.at))} · ${esc(entry.at.slice(11))}</time></li>`).join('')}</ol>`
    : '<p class="empty">Todavía no hay actividad. Prueba una cancelación desde la agenda.</p>'
}

function selectView(view) {
  const info = {
    agenda: ['Agenda', 'Agenda médica', 'Gestiona citas y recupera cupos para pacientes en lista de espera.'],
    waiting: ['Lista de espera', 'Lista de espera', 'Consulta quién está esperando un cupo por especialidad y centro.'],
    report: ['Panel de jefatura', 'Panel de jefatura', 'Mide la recuperación de cupos y prioriza los recordatorios.'],
    events: ['Actividad', 'Actividad', 'Consulta qué ocurrió con cada cita y con las ofertas enviadas.'],
  }
  document.querySelectorAll('[data-view]').forEach((button) => {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
    $(`${button.dataset.view}-view`).hidden = button.dataset.view !== view
  })
  ;['breadcrumb', 'title', 'subtitle'].forEach((id, index) => $(id).textContent = info[view][index])
  $('metrics').hidden = view !== 'agenda'
  $('launch').hidden = view !== 'agenda'
}

function renderDetail(feedback = '') {
  const row = state.agenda.find((appointment) => appointment.cita_id === focusedAppointment)
  const date = row.fecha_hora
  const actions = { ...routes, atendida: ['no_asistio'] }
  const labels = { confirmada: 'Confirmar', llego: 'Registrar llegada', atendida: 'Marcar atendida', no_asistio: 'Marcar inasistencia', cancelada: 'Cancelar cita' }
  const flags = risk(data.historial_asistencia, row.paciente_id) ? '<p class="sim-callout late"><strong>Riesgo de inasistencia</strong><br>Dos o más faltas en los últimos 90 días.</p>' : ''
  const end = new Date(stamp(date) + row.duracion_min * 60_000).toISOString().slice(0, 16)
  const start = reference.replace(' ', 'T')
  const latest = end > start ? end : start
  $('detail').innerHTML = `<div class="detail-body"><p class="eyebrow">${esc(row.cita_id)} · ${esc(row.centro_id)}</p><h3>${esc(row.especialidad)}</h3><p>${asDate(esc(date))} · ${esc(date.slice(11))} · Box ${esc(row.box)} · ${esc(row.paciente_id)}</p>
    ${pill(row.estado)}${flags}
    ${actions[row.estado] ? `<label class="date-field">Fecha y hora simuladas
      <input id="action-time" type="datetime-local" value="${start}" min="${start}"></label>
      <div class="time-presets"><button type="button" class="secondary-button" data-time="${start}">Fecha de referencia</button><button type="button" class="secondary-button" data-time="${latest}">Al terminar la cita</button></div>` : ''}
    <div class="detail-actions">${(actions[row.estado] || []).map((status) => `<button type="button" class="secondary-button" data-status="${status}">${labels[status]}</button>`).join('')}
    </div><p class="feedback" role="status">${esc(feedback)}</p></div>`
}

document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => selectView(button.dataset.view)))
document.querySelectorAll('[data-day]').forEach((button) => button.addEventListener('click', () => {
  day = button.dataset.day
  page = 0
  renderAgenda()
}))
for (const id of ['specialty', 'professional', 'box']) $(id).addEventListener('change', () => { page = 0; renderAgenda() })
$('next').addEventListener('click', () => { page++; renderAgenda() })
$('prev').addEventListener('click', () => { page--; renderAgenda() })
$('center').addEventListener('change', render)
$('scenario').addEventListener('change', renderSimulation)
$('launch').addEventListener('click', () => {
  $('sim-title').focus({ preventScroll: true })
  $('simulator').scrollIntoView({ block: 'nearest' })
})
$('reset-demo').addEventListener('click', () => {
  if (busy || (state.events.length && !window.confirm('¿Iniciar una sesión nueva? Puedes consultar el historial anterior desde Actividad.'))) return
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
  day = '16'
  page = 0
  for (const [id, value] of Object.entries({ specialty: '', professional: '', box: '', center: '', scenario: 'CIT-0068' })) $(id).value = value
  selectView('agenda')
  change('Demo reiniciada.')
})
$('rows').addEventListener('click', (event) => {
  const button = event.target.closest('[data-appointment]')
  if (!button) return
  focusedAppointment = button.dataset.appointment
  renderDetail()
  $('appointment-detail').showModal()
})
$('detail').addEventListener('click', async (event) => {
  const status = event.target.closest('[data-status]')?.dataset.status
  if (!status || busy) return
  const row = state.agenda.find((appointment) => appointment.cita_id === focusedAppointment)
  const selected = $('action-time').value
  const at = selected.replace('T', ' ')
  const changed = await perform({ action: 'transition', id: row.cita_id, status, at })
  if (!changed) {
    $('detail').querySelector('.feedback').textContent = $('api-feedback').textContent || 'El estado de la cita o el horario no permite este cambio.'
    return
  }
  change('Cita actualizada.')
  if (status === 'cancelada') {
    $('scenario').value = row.cita_id
    renderSimulation()
    $('appointment-detail').close()
    $('sim-title').focus({ preventScroll: true })
    $('simulator').scrollIntoView({ block: 'nearest' })
    return
  }
  renderDetail('Cita actualizada.')
})
$('detail').addEventListener('click', (event) => {
  const time = event.target.closest('[data-time]')?.dataset.time
  if (time) $('action-time').value = time
})
$('history-session').addEventListener('change', async (event) => {
  const selected = event.target.value
  if (busy) return
  if (!selected || selected === workspace) {
    $('offer-history').innerHTML = offerRows(state)
    $('events-list').innerHTML = eventRows(state)
    return
  }
  feedback()
  if (offline) {
    try {
      const archived = JSON.parse(localStorage.getItem(selected))
      $('offer-history').innerHTML = offerRows(archived)
      $('events-list').innerHTML = eventRows(archived)
    } catch { feedback('No se pudo cargar la sesión archivada.') }
    return
  }
  try {
    const response = await fetch('/api/agenda?workspace=' + encodeURIComponent(selected))
    const payload = await response.json()
    if (!response.ok) throw new Error(payload.message)
    $('offer-history').innerHTML = offerRows(payload.state)
    $('events-list').innerHTML = eventRows(payload.state)
  } catch (error) { feedback(error.message) }
})
$('simulation').addEventListener('click', async (event) => {
  const action = event.target.closest('[data-sim]')?.dataset.sim
  if (!action || busy) return
  const id = $('scenario').value
  const isCancellation = action === 'early' || action === 'late'
  const changed = await perform(isCancellation
    ? { action: 'cancel', id, at: scenarios[id][action] }
    : { action: 'respond', id, reply: action, at: $('reply-time').value.replace('T', ' ') })
  if (!changed) {
    announce($('api-feedback').textContent || 'El estado de la cita o el horario no permite este cambio.')
    return
  }
  const recovery = state.recoveries[id]
  const latest = state.events[0]
  change(latest ? `${latest.label}. ${latest.detail}` : 'Escenario actualizado.')
  const nextControl = $('simulation').querySelector(recovery?.status === 'open' ? '[data-sim="rejected"]' : 'button')
  ;(nextControl || $('scenario')).focus({ preventScroll: true })
})
render()
loading = sync()
