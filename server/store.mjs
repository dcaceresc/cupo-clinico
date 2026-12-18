import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

export function fileStore(directory) {
  const locks = new Map()
  async function read(key) {
    try {
      return await readFile(join(directory, key + '.json'), 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  async function compareAndSet(key, previous, next) {
    const pending = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
      if (await read(key) !== previous) return false
      await mkdir(directory, { recursive: true })
      const temp = join(directory, randomUUID() + '.tmp')
      await writeFile(temp, next)
      await rename(temp, join(directory, key + '.json'))
      return true
    })
    locks.set(key, pending)
    try {
      return await pending
    } finally {
      if (locks.get(key) === pending) locks.delete(key)
    }
  }
  return { read, compareAndSet }
}

export function redisStore(url, token) {
  const prefix = 'cupo-clinico:workspace:'
  async function command(...args) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(5_000),
    })
    const body = await response.json()
    if (!response.ok || body.error) throw new Error('El almacenamiento remoto no está disponible.')
    return body.result
  }
  const writeIfCurrent = `
    local saved = redis.call('GET', KEYS[1]) or ''
    if saved ~= ARGV[1] then return 0 end
    redis.call('SET', KEYS[1], ARGV[2])
    return 1
  `
  return {
    read: (key) => command('GET', prefix + key),
    compareAndSet: async (key, previous, next) =>
      await command('EVAL', writeIfCurrent, 1, prefix + key, previous ?? '', next) === 1,
  }
}
