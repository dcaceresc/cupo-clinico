import agendaApi from './vite.mjs'

export default {
  appType: 'mpa',
  plugins: [agendaApi],
  preview: { port: 4321 },
}
