import type { Connect, Plugin } from 'vite'
import { Readable } from 'node:stream'
import { handleAgenda } from './agenda-api.ts'

const middleware: Connect.NextHandleFunction = async (req, res, next) => {
  if (!req.url || req.url.split('?')[0] !== '/api/agenda') return next()
  const method = req.method
  const response = await handleAgenda(new Request(new URL(req.url, 'http://localhost'), {
    method,
    headers: Object.entries(req.headers).flatMap(([key, value]) =>
      [value].flat().filter(item => item !== undefined).map(item => [key, item] as [string, string])),
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: 'half' }),
  }))
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(await response.text())
}

export default {
  name: 'cupo-clinico-api',
  configureServer(server) { server.middlewares.use(middleware) },
  configurePreviewServer(server) { server.middlewares.use(middleware) },
} satisfies Plugin
