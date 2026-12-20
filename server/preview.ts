import agendaApi from './vite.ts'

export default {
  appType: 'mpa',
  plugins: [agendaApi],
  preview: { port: 4321 },
}
