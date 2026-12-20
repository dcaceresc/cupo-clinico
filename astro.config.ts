import react from '@astrojs/react'
import node from '@astrojs/node'
import vercel from '@astrojs/vercel'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'

export default defineConfig({
  output: 'static',
  integrations: [react()],
  adapter: process.env.VERCEL ? vercel() : node({ mode: 'standalone' }),
  vite: { plugins: [tailwindcss()] },
})
