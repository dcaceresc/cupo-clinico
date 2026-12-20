import { expect, test } from '@playwright/test'

for (const width of [1366, 375]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`R7: agenda and reports at ${width}px in ${colorScheme} mode`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
      await page.emulateMedia({ colorScheme })
      await page.goto('/')
      await expect(page.locator('#rows .risk-mark')).toBeVisible()
      await expect(page.locator('#specialty option').nth(1)).toBeAttached()
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await page.evaluate(() => document.fonts.ready)
      for (const profile of ['secretaria', 'jefa']) {
        if (profile === 'jefa') {
          await page.locator('#profile').selectOption(profile)
          await expect(page.locator('#report-metrics strong')).toHaveCount(6)
          await expect(page.locator('#reminders strong').first()).toBeVisible()
        }
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
          window.scrollTo(0, 0)
        })
        expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true)
        await expect(page).toHaveScreenshot(`${width}-${colorScheme}-${profile}.png`, { fullPage: true })
      }
    })
  }
}
