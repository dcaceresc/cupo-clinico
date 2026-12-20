import assert from 'node:assert/strict'
import test from 'node:test'
import { localConfig } from '../server/db/local.ts'

test('Local database scripts always select isolated loopback targets', () => {
  const env = { CUPO_DB_PASSWORD: 'example', PGHOST: 'remote.invalid', PGDATABASE: 'other' }
  const dev = localConfig('development', env)
  const integration = localConfig('test', env)
  assert.equal(dev.host, '127.0.0.1')
  assert.equal(integration.host, dev.host)
  assert.equal(dev.database, 'cupo_dev')
  assert.equal(integration.database, 'cupo_test')
  assert.equal(dev.port, 55432)
  assert.equal(integration.port, 55433)
  assert.equal(localConfig('test', { ...env, CUPO_TEST_DB_PORT: '55600' }).port, 55600)
})

test('Local database settings reject missing passwords, invalid ports and shared ports', () => {
  assert.throws(() => localConfig('development', {}), /CUPO_DB_PASSWORD/)
  for (const port of ['0', '65536', 'tcp', '55432']) {
    assert.throws(() => localConfig('test', { CUPO_DB_PASSWORD: 'example', CUPO_TEST_DB_PORT: port }), {
      message: 'Invalid local database settings: CUPO_TEST_DB_PORT',
    })
  }
})
