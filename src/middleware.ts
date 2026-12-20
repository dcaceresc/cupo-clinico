import { defineMiddleware } from 'astro:middleware'
import { withTiming } from '../server/timing.ts'
import { apiError, sessionContext } from '../server/api/http.ts'

export const onRequest = defineMiddleware(async ({ url, locals }, next) => {
  if (!/^\/api\/v1(?:\/|$)/.test(url.pathname)) return next()

  async function handle() {
    const context = sessionContext(url.searchParams)
    if (context instanceof Response) return context
    locals.workspace = context.workspace
    try {
      return await next()
    } catch {
      return apiError('internal')
    }
  }
  return import.meta.env.DEV ? withTiming(handle) : handle()
})
