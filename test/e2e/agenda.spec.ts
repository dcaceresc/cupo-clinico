import { expect, test } from '@playwright/test'
import type { Page, Response } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

async function setClock(page: Page, time: string) {
  await page.locator('#simulation-clock').click()
  await page.locator('#clock-day').selectOption('2026-12-17')
  await page.locator('#clock-time').fill(time)
  await page.locator('#clock-apply').click()
  await expect(page.locator('#clock-dialog')).toHaveCount(0)
  await expect(page.locator('#agenda-day')).toHaveValue('2026-12-17')
}

async function openAppointment(page: Page, patient: string, id: string) {
  await page.locator('[data-group="confirmed"]').click()
  await page.locator('#patient-search').fill(patient)
  await page.locator(`#rows:not([inert]) [data-appointment="${id}"]`).click()
  await expect(page.locator('#detail details')).toBeVisible()
}

for (const offline of [false, true]) {
  test(`CA1/R5: reassign a slot and review offer history ${offline ? 'offline' : 'online'}`, async ({
    page,
    context,
  }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    if (offline) {
      await context.setOffline(true)
      await page.setViewportSize({ width: 375, height: 812 })
      page.on('request', request => {
        if (request.url().startsWith('http')) errors.push('Unexpected network request')
      })
    }
    await page.goto(offline ? pathToFileURL(resolve('dist/demo-local.html')).href : '/')
    await setClock(page, '08:55')
    await page.reload()
    await expect(page.locator('#agenda-day')).toHaveValue('2026-12-17')
    await openAppointment(page, 'PAC-200', 'CIT-0068')
    await expect(page.locator('[data-status="no_asistio"]')).toBeDisabled()
    await page.locator('[data-status="cancelada"]').click()
    await expect(page.locator('#offers')).toContainText('PAC-022')
    await page.keyboard.press('Escape')
    await page.locator('#slots-tab').click()
    await page.locator('[data-slot="CIT-0068"]').click()
    await page.locator('[data-reply="rejected"]').click()
    await expect(page.locator('#offers')).toContainText('PAC-014')
    await page.locator('[data-reply="accepted"]').click()
    await expect(page.locator('#slot-outcome.success')).toContainText('PAC-014')
    await page.locator('#profile').selectOption('jefa')
    await page.locator('#reminders-tab').press('ArrowRight')
    await expect(page.locator('#history-tab')).toHaveAttribute('aria-selected', 'true')
    await page.locator('#history-search').fill('acepto')
    await expect(page.locator('#offer-history tr')).toHaveCount(1)
    await expect(page.locator('#offer-history')).toContainText('PAC-014')
    await page.locator('#profile').selectOption('secretaria')
    await setClock(page, '10:01')
    await openAppointment(page, 'PAC-014', 'CIT-0068-R')
    await page.locator('[data-status="no_asistio"]').click()
    await expect(page.locator('#detail .no_asistio')).toBeVisible()
    expect(errors).toEqual([])
  })
}

test('R1: synchronize arrivals, closures and a running reset across tabs', async ({ context, page }) => {
  const other = await context.newPage()
  await Promise.all([page.goto('/'), other.goto('/')])
  await expect(other.locator('#rows [data-appointment]').first()).toBeVisible()
  await setClock(page, '09:30')
  await expect(other.locator('#agenda-day')).toHaveValue('2026-12-17')
  await openAppointment(other, 'PAC-193', 'CIT-0060')
  await expect(other.locator('[data-status="no_asistio"]')).toBeDisabled()
  await setClock(page, '09:31')
  await expect(other.locator('[data-status="no_asistio"]')).toBeEnabled()
  await other.locator('[data-status="llego"]').click()
  await expect(other.locator('#detail .llego')).toBeVisible()
  await setClock(page, '10:00')
  await expect(other.locator('#detail .llego')).toBeVisible()
  await page.locator('[data-group="history"]').click()
  for (const [patient, status] of [
    ['PAC-221', 'cancelada'],
    ['PAC-144', 'no_asistio'],
  ]) {
    await page.locator('#patient-search').fill(patient)
    await expect(
      page
        .locator('#rows:not([inert]) tr')
        .filter({ hasText: patient })
        .locator('.' + status),
    ).toBeVisible()
  }
  await page.locator('#reset-demo').click()
  await page.locator('.swal2-confirm').click()
  await expect(other.locator('#appointment-detail')).toHaveCount(0)
  await expect(other.locator('#patient-search')).toHaveValue('')
  await expect(other.locator('#agenda-day')).toHaveValue('2026-12-16')
  await expect(other.locator('#simulation-clock time')).toHaveText(/16\/12\/2026 12:00:0[1-9]/)
})

test('CA1: load only visible resources and reuse cached pages without polling', async ({ page }) => {
  const opening: Response[] = []
  function capture(response: Response) {
    if (new URL(response.url()).pathname.startsWith('/api/')) opening.push(response)
  }
  page.on('response', capture)
  const pending = new Set<string>()
  const duplicates: string[] = []
  let paths: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/')) return
    paths.push(url.pathname.replace('/api/v1/', ''))
    if (pending.has(request.url())) duplicates.push(url.pathname)
    pending.add(request.url())
  })
  page.on('requestfinished', request => pending.delete(request.url()))
  page.on('requestfailed', request => pending.delete(request.url()))
  function checkPaths(...expected: string[]) {
    expect(paths.sort()).toEqual(expected.sort())
    paths = []
  }
  const initial = await page.goto('/')
  const rows = page.locator('#rows:not([inert]) [data-appointment]')
  await expect(rows).toHaveCount(1)
  for (const field of ['specialty', 'professional', 'box']) {
    await expect(page.locator('#' + field + ' option').nth(1)).toBeAttached()
  }
  checkPaths('appointments', 'catalogs/boxes', 'catalogs/professionals', 'catalogs/specialties', 'clock', 'session')
  page.off('response', capture)
  expect(opening).toHaveLength(6)
  // Firefox puede restaurar el estado de los botones antes de que React hidrate la agenda.
  const html = (await initial!.text()).toLowerCase()
  for (const id of ['previous-day', 'prev', 'next', 'simulation-clock']) {
    const tag = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0] ?? ''
    expect(tag).toContain('autocomplete="off"')
    expect(tag).toContain('disabled')
  }
  expect(opening.every(response => !response.headers()['server-timing'])).toBe(true)
  const bodies = await Promise.all(opening.map(response => response.body()))
  const bytes = bodies.reduce((sum, body) => sum + body.length, 0)
  expect(bytes).toBeLessThan(10000)
  console.log('Initial JSON bytes', bytes)
  await page.locator('#next-day').click()
  await expect(rows).toHaveCount(7)
  checkPaths('appointments')
  await page.locator('#today').click()
  await expect(rows).toHaveCount(1)
  checkPaths()
  await page.locator('[data-view=waiting]').click()
  await expect(page.locator('#waiting-rows tr strong')).toHaveCount(7)
  await expect(page.locator('#center option').nth(1)).toBeAttached()
  checkPaths('catalogs/centers', 'waiting-list')
  await page.locator('#profile').selectOption('jefa')
  await expect(page.locator('#reminders strong').first()).toBeVisible()
  await expect(page.locator('#report-metrics strong')).toHaveCount(6)
  checkPaths('reports/metrics', 'reports/reminders')
  await page.locator('#history-tab').click()
  await expect(page.locator('#offer-history .empty')).toBeVisible()
  checkPaths('offers')
  await page.locator('#profile').selectOption('secretaria')
  await setClock(page, '08:55')
  await expect(rows).toHaveCount(7)
  await expect.poll(() => pending.size).toBe(0)
  paths = []
  await expect(page.locator('#simulation-clock time')).toHaveText(/08:55:0[3-9]/)
  checkPaths()
  expect(duplicates).toEqual([])
})

test('R2/R5: display the confirmed offer without blocking on secondary reads', async ({ page }) => {
  await page.goto('/')
  await setClock(page, '08:55')
  await openAppointment(page, 'PAC-200', 'CIT-0068')

  async function hold(path: string) {
    const gate = Promise.withResolvers<void>()
    await page.route(
      path,
      async route => {
        await gate.promise
        await route.continue()
      },
      { times: 1 },
    )
    return gate.resolve
  }
  const cancel = await hold('**/api/v1/appointments/CIT-0068/cancel?*')
  const blocking: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET' && path.startsWith('/api/v1/')) blocking.push(path)
  })
  await page.locator('[data-status=cancelada]').click()
  await expect(page.locator('#detail')).toContainText('Cancelando cita…')
  await expect(page.locator('#detail .detail-actions span').first()).toBeVisible()
  await expect(page.locator('#slots-tab')).toBeHidden()
  await page.locator('#appointment-detail').screenshot({ path: test.info().outputPath('cancel.png') })
  cancel()
  await expect(page.locator('#offers')).toContainText('PAC-022')
  await expect(page.locator('#slots-tab')).toBeVisible()
  expect(blocking).toEqual([])
  await page.keyboard.press('Escape')
  const slotReads: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/slots') slotReads.push(request.url())
  })
  await page.locator('#slots-tab').click()
  await expect(page.locator('#slot-rows')).toContainText('PAC-022')
  await page.locator('[data-slot="CIT-0068"]').click()
  expect(slotReads).toEqual([])
  const reply = await hold('**/api/v1/offers/*/response?*')
  await page.locator('[data-reply=rejected]').click()
  await expect(page.locator('#offer-dialog')).toContainText('Registrando respuesta…')
  reply()
  await expect(page.locator('#offers')).toContainText('PAC-014')
  await page.locator('[data-reply=accepted]').click()
  await expect(page.locator('#slot-outcome.success')).toContainText('PAC-014')
  await expect(page.locator('#slots-tab')).toBeHidden()
  expect(blocking).toEqual([])
})

test('R1: reuse the history requested on intent without fetching the visible appointment again', async ({ page }) => {
  await page.goto('/')
  await setClock(page, '08:55')
  await page.locator('[data-group="confirmed"]').click()
  await page.locator('#patient-search').fill('PAC-200')
  const button = page.locator('#rows:not([inert]) [data-appointment="CIT-0068"]')
  await expect(button).toBeVisible()
  const requests: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.includes('/appointments/CIT-0068')) requests.push(path)
  })
  const loaded = page.waitForResponse(response => response.url().includes('/appointments/CIT-0068/events'))
  await button.focus()
  await loaded
  await button.press('Enter')
  await expect(page.locator('[data-status=cancelada]')).toBeEnabled()
  expect(requests).toEqual(['/api/v1/appointments/CIT-0068/events'])
})

test('R2/R5: query the full slot page once a second offer is pending', async ({ page }) => {
  await page.goto('/')
  await setClock(page, '08:55')
  for (const [patient, id, candidate] of [
    ['PAC-200', 'CIT-0068', 'PAC-022'],
    ['PAC-161', 'CIT-0070', 'PAC-013'],
  ]) {
    await openAppointment(page, patient, id)
    await page.locator('[data-status=cancelada]').click()
    await expect(page.locator('#offers')).toContainText(candidate)
    await page.keyboard.press('Escape')
  }
  const gate = Promise.withResolvers<void>()
  await page.route('**/api/v1/slots?*', async route => {
    await gate.promise
    await route.continue()
  })
  await page.locator('#slots-tab').click()
  await expect(page.locator('#slot-rows[aria-busy=true] .loading-row')).toHaveCount(2)
  await expect(page.locator('#slots-pages-caption')).toHaveText('Cargando…')
  gate.resolve()
  await expect(page.locator('[data-slot]')).toHaveCount(2)
  await expect(page.locator('#slot-rows')).toContainText('PAC-013')
})

test('R1: preview a confirmation, roll back on conflict and reuse the successful response', async ({ page }) => {
  await page.goto('/')
  await setClock(page, '08:55')
  await page.locator('#patient-search').fill('PAC-209')
  await page.locator('#rows:not([inert]) [data-appointment="CIT-0054"]').click()
  await expect(page.locator('#detail details')).toBeVisible()
  const gate = Promise.withResolvers<void>()
  await page.route(
    '**/api/v1/appointments/CIT-0054/confirm?*',
    async route => {
      await gate.promise
      await route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'Conflicto de prueba' } } })
    },
    { times: 1 },
  )
  await page.locator('[data-status=confirmada]').click()
  await expect(page.locator('#detail .confirmada')).toBeVisible()
  await expect(page.locator('#detail')).toContainText('Pendiente de confirmación')
  await expect(page.locator('#rows .agendada')).toBeVisible()
  gate.resolve()
  await expect(page.locator('#detail .agendada')).toBeVisible()
  await expect(page.locator('#detail .feedback')).toContainText('Conflicto de prueba')
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().includes('/api/v1/')) requests.push(new URL(request.url()).pathname)
  })
  await page.locator('[data-status=confirmada]').click()
  await expect(page.locator('#detail .feedback')).toHaveText('Cita actualizada.')
  await expect(page.locator('#rows [data-appointment="CIT-0054"]')).toHaveCount(0)
  await page.locator('[data-status=llego]').click()
  await expect(page.locator('[data-status=atendida]')).toBeVisible()
  await page.locator('#detail summary').click()
  await expect(page.locator('#detail details')).toContainText('Llegó')
  expect(requests).toEqual(['/api/v1/appointments/CIT-0054/confirm', '/api/v1/appointments/CIT-0054/arrival'])
})

test('R1: reuse the visible template when the first confirmation creates a session', async ({ page }) => {
  await page.goto('/')
  await page.locator('#next-day').click()
  await page.locator('#patient-search').fill('PAC-209')
  await page.locator('#rows:not([inert]) [data-appointment="CIT-0054"]').click()
  await expect(page.locator('#detail details')).toBeVisible()
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().includes('/api/v1/')) requests.push(new URL(request.url()).pathname)
  })
  await page.locator('[data-status=confirmada]').click()
  await expect(page.locator('#detail .feedback')).toHaveText('Cita actualizada.')
  await expect(page.locator('#detail .confirmada')).toBeVisible()
  await expect(page.locator('#rows [data-appointment]')).toHaveCount(0)
  expect(requests).toEqual(['/api/v1/appointments/CIT-0054/confirm'])
})

test('CA1: reuse day, page, waiting and report preloads on navigation', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#rows [data-appointment]')).toHaveCount(1)
  const reads: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/v1/') || path.includes('/Reports.')) reads.push(path)
  })
  const day = page.locator('#next-day')
  const next = page.locator('#next')
  const list = page.locator('[data-view=waiting]')
  const rows = page.locator('#rows:not([inert]) [data-appointment]')
  const first = page.waitForResponse(response => response.url().includes('/appointments?'))
  await day.hover()
  await first
  await expect(rows).toHaveCount(1)
  await day.click()
  await expect(rows).toHaveCount(7)
  const second = page.waitForResponse(
    response => response.url().includes('/appointments?') && response.url().includes('page=2'),
  )
  await next.focus()
  await second
  await next.press('Enter')
  await expect(page.locator('#pages-caption')).toHaveText(/^8–/)
  expect(reads.splice(0)).toEqual(['/api/v1/appointments', '/api/v1/appointments'])
  const waiting = page.waitForResponse(response => response.url().includes('/waiting-list?'))
  const centers = page.waitForResponse(response => response.url().includes('/catalogs/centers?'))
  await list.hover()
  await Promise.all([waiting, centers])
  await list.click()
  await expect(page.locator('#waiting-rows tr strong')).toHaveCount(7)
  expect(reads.splice(0).sort()).toEqual(['/api/v1/catalogs/centers', '/api/v1/waiting-list'])
  const reports = page.waitForResponse(response => response.url().includes('/Reports.'))
  await page.locator('#profile').focus()
  await reports
  expect(reads).toHaveLength(1)
  await page.locator('#profile').selectOption('jefa')
  await expect(page.locator('#report-metrics strong')).toHaveCount(6)
  expect(reads.filter(path => path.includes('/Reports.'))).toHaveLength(1)
})

test('CA1: skip short intent and data saver, cancel abandoned requests and adopt in-flight reads', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#rows [data-appointment]')).toHaveCount(1)
  const next = page.locator('#next-day')
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().includes('/appointments?')) requests.push(request.url())
  })
  await next.focus()
  await next.blur()
  await page.waitForTimeout(200)
  expect(requests).toHaveLength(0)
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } }),
  )
  await next.focus()
  await page.waitForTimeout(200)
  expect(requests).toHaveLength(0)
  await next.blur()
  await page.evaluate(() => Reflect.deleteProperty(navigator, 'connection'))
  const gate = Promise.withResolvers<void>()
  await page.route('**/api/v1/appointments?*', async route => {
    await gate.promise
    await route.continue()
  })
  const aborted = page.waitForEvent('requestfailed', request => request.url().includes('/appointments?'))
  await next.focus()
  await expect.poll(() => requests.length).toBe(1)
  await next.blur()
  await aborted
  await next.hover()
  await expect.poll(() => requests.length).toBe(2)
  await next.click()
  gate.resolve()
  await expect(page.locator('#rows:not([inert]) [data-appointment]')).toHaveCount(7)
  expect(requests).toHaveLength(2)
})

test('CA1: prefetch waiting pages by cursor and reset navigation when filtering', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#rows [data-appointment]').first()).toBeVisible()
  await page.locator('[data-view=waiting]').click()
  const patients = page.locator('#waiting-rows strong')
  await expect(patients).toHaveCount(7)
  const first = await patients.allTextContents()
  const requests: URL[] = []
  page.on('request', request => {
    if (request.url().includes('/waiting-list?')) requests.push(new URL(request.url()))
  })
  await page.locator('#waiting-next').focus()
  await expect.poll(() => requests.length).toBe(1)
  expect(requests[0].searchParams.get('cursor')).toBeTruthy()
  await page.locator('#waiting-next').press('Enter')
  await expect(page.locator('#waiting-pages-caption')).toHaveText(/^8–/)
  await page.locator('#waiting-prev').click()
  await expect(patients).toHaveText(first)
  expect(requests).toHaveLength(1)
  await page.locator('#center').selectOption('CEN-01')
  await expect.poll(() => requests.length).toBe(2)
  expect(requests[1].searchParams.has('cursor')).toBe(false)
  expect(requests[1].searchParams.get('page')).toBe('1')
})
