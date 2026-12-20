import assert from 'node:assert/strict'
import test from 'node:test'
import { neonConfig } from '../server/db/connection.ts'

test('Neon: reject missing credentials and unrelated hosts', () => {
  for (const value of [
    undefined,
    'postgres://example.neon.tech/db',
    'postgres://u:p@example.neon.tech.invalid/db',
    'http://u:p@example.neon.tech/db',
  ]) {
    assert.throws(() => neonConfig(value), /Neon/)
  }
})

test('Neon: keep TLS verification and ignore host overrides', () => {
  const config = neonConfig('postgresql://u:p@example-pooler.neon.tech/db?sslmode=disable&host=localhost')
  assert.equal(config.host, 'example-pooler.neon.tech')
  assert.deepEqual(config.ssl, { rejectUnauthorized: true })
  assert.equal(config.enableChannelBinding, true)
})
