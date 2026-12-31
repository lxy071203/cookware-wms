import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'
import { openDb, random, today } from '../server/db.mjs'
import { application } from '../server/app.mjs'
import { snapshot, transactions } from '../server/queries.mjs'

test('独立文件库初始化、正式登录与过账、关闭重开及流水核对', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'mendhaev-wms-test-'))
  t.after(() => {
    if (dirname(tmp) === tmpdir()) rmSync(tmp, { recursive: true, force: true })
  })
  const secrets = { admin: random(), keeper: random(), reader: random() }
  const init = () =>
    spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../server/init.mjs', import.meta.url)), '--sample', '--passwords-stdin'],
      { env: { ...process.env, WMS_DATA_DIR: tmp }, input: JSON.stringify(secrets), encoding: 'utf8' }
    )
  const run = init()
  assert.equal(run.status, 0)
  assert.ok(Object.values(secrets).every((p) => !(run.stdout + run.stderr).includes(p)))
  assert.notEqual(init().status, 0)
  const file = join(tmp, 'warehouse.sqlite')
  const db = openDb(file)
  const origin = 'https://wms.example.org'
  const server = application(db, { publicOrigin: origin }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const headers = { origin, 'content-type': 'application/json' }
  const call = (name, body) =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/' + name, {
      headers,
      method: body ? 'POST' : 'GET',
      body: body && JSON.stringify(body)
    })
  let stack
  try {
    const login = await call('login', { username: 'keeper', password: secrets.keeper })
    assert.equal(login.status, 200)
    const auth = await login.json()
    assert.equal(auth.demo, false)
    const cookie = login.headers.get('set-cookie')
    assert.ok(cookie.includes('HttpOnly') && cookie.includes('SameSite=Strict') && cookie.includes('Secure'))
    headers.cookie = cookie.split(';')[0]
    headers['x-csrf-token'] = auth.csrf
    headers['idempotency-key'] = random()
    const incoming = await call('inbounds', {
      product: 'BZP-JG-0001',
      location: 'A1-01-04-01',
      productionDate: today(-100),
      source: '冲压',
      height: 95,
      weight: 100,
      qty: 72,
      layers: 6,
      piecesPerLayer: 12,
      separator: '纸板',
      status: '待包装'
    })
    assert.equal(incoming.status, 200)
    const row = await incoming.json()
    stack = row.stack
    headers['idempotency-key'] = random()
    const pick = await call('outbounds', {
      ...row,
      version: 1,
      qty: 17,
      target: '包装二线',
      recipient: '测试员'
    })
    assert.equal(pick.status, 200)
    assert.equal((await pick.json()).qty, 55)
    const start = performance.now()
    for (const endpoint of [
      'overview',
      'products',
      'locations',
      'transactions',
      'stacks',
      'exports/warehouse'
    ]) {
      const res = await call(endpoint)
      assert.equal(res.status, 200)
      await res.json()
    }
    t.diagnostic('临时库六次读取合计 ' + Math.round(performance.now() - start) + ' ms')
    assert.equal((await call('logout', {})).status, 200)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    db.close()
  }
  const reopened = openDb(file)
  try {
    const row = snapshot(reopened).stacks.find((s) => s.stack === stack)
    assert.deepEqual([row.qty, row.topQty, row.layers], [55, 7, 5])
    assert.deepEqual(
      transactions(reopened)
        .filter((t) => t.stack === stack)
        .map((t) => t.change),
      [-17, 72]
    )
    assert.equal(reopened.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    reopened.close()
  }
})
