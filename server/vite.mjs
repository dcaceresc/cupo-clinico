import { Readable } from 'node:stream'
import { handleAgenda } from './agenda-api.mjs'

async function middleware(req, res, next) {
  if (req.url.split('?')[0] !== '/api/agenda') return next()
  const method = req.method
  const response = await handleAgenda(new Request(new URL(req.url, 'http://localhost'), {
    method,
    headers: req.headers,
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: Readable.toWeb(req), duplex: 'half' }),
  }))
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(await response.text())
}

export default {
  name: 'cupo-clinico-api',
  configureServer(server) { server.middlewares.use(middleware) },
  configurePreviewServer(server) { server.middlewares.use(middleware) },
}
