import { defineConfig } from '@playwright/test'
import { resolve } from 'node:path'

const baseURL = 'http://127.0.0.1:4371'

export default defineConfig({
  testDir: './test/e2e',
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  retries: 0,
  timeout: 45_000,
  reporter: 'list',
  snapshotPathTemplate: '{testDir}/screenshots/{arg}{ext}',
  expect: {
    timeout: 8000,
    toHaveScreenshot: { animations: 'disabled', maxDiffPixelRatio: 0.002 },
  },
  use: {
    baseURL,
    browserName: 'chromium',
    locale: 'es-CL',
    timezoneId: 'America/Santiago',
    reducedMotion: 'reduce',
    viewport: { width: 1366, height: 900 },
    launchOptions: { args: ['--font-render-hinting=none'] },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm preview --ignore-lock --host 127.0.0.1 --port 4371',
    url: baseURL,
    reuseExistingServer: false,
    env: {
      CUPO_STORAGE: 'legacy',
      CUPO_STORE_DIRECTORY: resolve('test-results/sessions'),
      UPSTASH_REDIS_REST_URL: '',
      KV_REST_API_URL: '',
      UPSTASH_REDIS_REST_TOKEN: '',
      KV_REST_API_TOKEN: '',
    },
  },
})
