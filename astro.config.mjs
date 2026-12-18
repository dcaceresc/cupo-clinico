import { defineConfig } from 'astro/config'
import agendaApi from './server/vite.mjs'

export default defineConfig({ output: 'static', vite: { plugins: [agendaApi] } })
