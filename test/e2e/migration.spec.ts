import { expect, test } from '@playwright/test'
import { workspaceKey } from '../../src/lib/dashboard/workspace.ts'

test('R1: recover a missing session and persist the new PostgreSQL workspace', async ({ page }) => {
  await page.addInitScript(key => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(crypto.randomUUID()))
  }, workspaceKey)
  await page.goto('/')
  await expect(page.locator('#rows .risk-mark')).toBeVisible()
  expect(await page.evaluate(key => localStorage.getItem(key), workspaceKey)).toBeNull()
  await page.locator('#reset-demo').click()
  await page.locator('.swal2-confirm').click()
  await expect.poll(() => page.evaluate(key => Boolean(localStorage.getItem(key)), workspaceKey)).toBe(true)
  const saved = await page.evaluate(key => localStorage.getItem(key), workspaceKey)
  await page.reload()
  await expect(page.locator('#rows .risk-mark')).toBeVisible()
  expect(
    await page.evaluate(([key, expected]) => localStorage.getItem(key) === expected, [workspaceKey, saved!] as const),
  ).toBe(true)
})

test('API: serve only v1 operations in the Scalar reference', async ({ page, request }) => {
  expect((await request.get('/api/agenda')).status()).toBe(404)
  await page.goto('/docs/')
  await expect(page.locator('[data-scalar-client]')).toContainText('/api/v1/session')
  await expect(page.locator('#api-summary')).toBeHidden()
})
