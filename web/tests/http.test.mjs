import { test } from 'node:test'
import assert from 'node:assert/strict'
import { random } from '../server/db.mjs'
import { setup } from './http-client.mjs'

test('正式模式要求密码，匿名用户、只读角色和缺少请求校验的操作被拒绝', async (t) => {
  const { client, login } = await setup(t)
  const guest = client()
  assert.equal((await guest('/stacks')).status, 401)
  assert.equal((await guest('/session')).data.demo, false)
  assert.notEqual((await guest('/login', { demoRole: 'admin' })).status, 200)
  const reader = await login('reader')
  assert.equal((await reader('/stacks')).status, 200)
  for (const path of [
    '/products',
    '/inbounds',
    '/stocktakes',
    '/reversals',
    '/outbounds',
    '/stacks',
    '/users'
  ])
    assert.equal((await reader(path, {})).status, 403)
  const keeper = await login('keeper')
  assert.equal((await keeper('/users')).status, 403)
  assert.equal((await keeper('/logs')).status, 403)
  assert.equal((await keeper('/inbounds', {}, { 'x-csrf-token': '' })).status, 403)
  assert.equal((await keeper('/logout', {})).status, 200)
  assert.equal((await keeper('/transactions')).status, 401)
})
test('两位库管同时领用，只有一笔成功且明细与汇总同步', async (t) => {
  const { login } = await setup(t)
  const [a, b] = await Promise.all([login('keeper'), login('keeper')])
  const row = (await a('/stacks')).data.find((s) => s.stack === 'TP-0031')
  const request = { ...row, target: '一线', recipient: '测试人员', qty: 52, nonFifo: true }
  const results = await Promise.all(
    [a, b].map((call) => call('/outbounds', request, { 'idempotency-key': random() }))
  )
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const live = (await a('/overview')).data
  assert.equal(live.stacks.find((s) => s.stack === row.stack).qty, 20)
  assert.equal((await a('/transactions')).data[0].change, -52)
  const csv = await a('/exports/transactions.csv')
  assert.match(csv.headers.get('content-type'), /^text\/csv/)
  assert.ok(csv.data.includes(row.stack))
  const json = (await b('/exports/warehouse')).data
  assert.ok(!('recipient' in json.transactions[0]))
  assert.equal(json.stacks.length, live.stacks.length)
})
test('权限变更撤销原会话，日志不保存口令，托盘停用与安全预警生效', async (t) => {
  const { login } = await setup(t)
  const admin = await login('admin'),
    employee = await login('keeper')
  const workers = (await admin('/users')).data
  const account = workers.find((u) => u.role === 'keeper')
  assert.equal(account.passwordHash, undefined)
  const password = random()
  assert.equal((await admin('/users', { ...account, active: false, password })).status, 200)
  assert.equal((await employee('/session')).data.user, null)
  assert.ok(!JSON.stringify((await admin('/logs')).data).includes(password))
  const pos = (await admin('/locations')).data.find((l) => l.stack)
  assert.equal((await admin('/locations', { ...pos, edit: true, active: false })).status, 409)
  assert.equal((await admin('/locations', { ...pos, edit: true, maxHeight: 35 })).status, 200)
  assert.ok((await admin('/overview')).data.warnings.some((w) => w.alert === '超高' && w.stack === pos.stack))
})
