import assert from 'node:assert/strict'
import test from 'node:test'
import { withTiming, measure } from '../server/timing.ts'

test('API: isolate concurrent server timings and exclude request data', async () => {
  const request = (name: 'read' | 'write') =>
    withTiming(async () => {
      const value = await measure(name, async () => 'private')
      return Response.json(value)
    })
  const [read, write] = await Promise.all([request('read'), request('write')])
  assert.match(read.headers.get('server-timing')!, /^read;dur=\d+\.\d{2}, total;dur=\d+\.\d{2}$/)
  assert.match(write.headers.get('server-timing')!, /^write;dur=\d+\.\d{2}, total;dur=\d+\.\d{2}$/)
  const plain = await measure('read', async () => Response.json({}))
  assert.equal(plain.headers.has('server-timing'), false)
})
