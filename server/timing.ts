import { AsyncLocalStorage } from 'node:async_hooks'

const timings = new AsyncLocalStorage<string[]>()

export async function withTiming(handle: () => Promise<Response>) {
  const entries: string[] = []
  return timings.run(entries, async () => {
    const response = await measure('total', handle)
    response.headers.set('Server-Timing', entries.join(', '))
    return response
  })
}

export async function measure<T>(
  name: 'total' | 'read' | 'write' | 'body' | 'json' | 'transaction',
  run: () => T | Promise<T>,
): Promise<T> {
  const entries = timings.getStore()
  if (!entries) return run()
  const start = performance.now()
  try {
    return await run()
  } finally {
    entries.push(name + ';dur=' + (performance.now() - start).toFixed(2))
  }
}
