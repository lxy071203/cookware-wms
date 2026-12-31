import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { get } from 'node:http'
import { random, openDb, matchPassword } from '../server/db.mjs'
import { application } from '../server/app.mjs'
import { seed, demoPeople } from '../server/seed.mjs'
import { demoRoles } from '../server/access.mjs'
import { setup } from './http-client.mjs'

test('管理员只重置目标密码，旧会话全部撤销，姓名、权限、停用状态及日志保密性不变', async (t) => {
  const { login, client, db, keys } = await setup(t)
  const admin = await login('admin')
  const first = await login('keeper')
  const second = await login('keeper')
  const users = (await admin('/users')).data
  const actor = users.find((u) => u.username === 'admin')
  const target = users.find((u) => u.username === 'keeper')
  const password = random()
  const request = { id: target.id, password }
  const reset = '/reset-password'
  assert.equal((await client()(reset, request)).status, 401)
  assert.equal((await first(reset, request)).status, 403)
  assert.equal((await admin(reset, request, { 'x-csrf-token': '' })).status, 403)
  assert.equal((await admin(reset, { ...request, password: random().slice(0, 9) })).status, 400)
  assert.equal((await admin(reset, { ...request, password: password.repeat(5) })).status, 400)
  assert.equal((await admin(reset, { ...request, id: actor.id })).status, 400)
  assert.equal((await admin(reset, { ...request, id: 999 })).status, 404)
  assert.equal((await first('/stacks')).status, 200)
  const done = await admin(reset, { ...request, role: 'admin', displayName: '旧表单', active: false })
  assert.deepEqual(done.data, { ok: true })
  assert.equal((await first('/stacks')).status, 401)
  assert.equal((await second('/session')).data.user, null)
  assert.deepEqual(
    (await admin('/users')).data.find((u) => u.id === target.id),
    target
  )
  assert.equal((await first('/login', { username: 'keeper', password: keys.keeper })).status, 401)
  assert.equal((await first('/login', { username: 'keeper', password })).data.user.role, 'keeper')
  const disabled = users.find((u) => u.role === 'reader')
  assert.equal((await admin('/users', { ...disabled, active: false })).status, 200)
  assert.equal((await admin(reset, { id: disabled.id, password })).status, 200)
  assert.equal((await client()('/login', { username: 'reader', password })).status, 401)
  assert.equal(db.prepare('SELECT active FROM account WHERE id=?').get(disabled.id).active, 0)
  const logs = (await admin('/logs')).data
  assert.ok(logs.some((l) => l.action === '重置密码' && l.subject === 'keeper' && l.userId === actor.id))
  assert.ok(!JSON.stringify(logs).includes(password))
  assert.ok(!JSON.stringify((await admin('/users')).data).includes(password))
})

test('本人改密须核验当前密码，成功后包括当前浏览器在内的会话都失效', async (t) => {
  const { login, client, keys } = await setup(t)
  const me = await login('admin')
  const peer = await login('admin')
  const password = random()
  assert.equal((await me('/password', { oldPassword: random(), password })).status, 400)
  assert.equal((await peer('/users')).status, 200)
  const done = await me('/password', { oldPassword: keys.admin, password })
  assert.equal(done.status, 200)
  assert.match(done.headers.get('set-cookie'), /^wms\.sid=;/)
  assert.equal((await peer('/users')).status, 401)
  assert.equal((await me('/session')).data.user, null)
  assert.equal((await client()('/login', { username: 'admin', password: keys.admin })).status, 401)
  assert.equal((await client()('/login', { username: 'admin', password })).data.user.role, 'admin')
})

test('全站模式只能由正式管理员启停，独立设备可点选七岗，关闭并重新开启也无法复用旧登录', async (t) => {
  const { login, client, db } = await setup(t)
  const admin = await login('admin')
  const guest = client()
  const user = await login('keeper')
  const action = '/demo-mode'
  const enable = { enabled: true }
  assert.equal((await guest('/session')).data.demoEnabled, false)
  assert.equal((await guest(action, enable)).status, 401)
  assert.equal((await user(action, enable)).status, 403)
  assert.equal((await admin(action, enable, { 'x-csrf-token': '' })).status, 403)
  assert.equal((await admin(action, enable, { origin: 'https://other.example.org' })).status, 403)
  assert.equal((await admin(action, { enabled: 'false' })).status, 400)
  assert.equal((await admin(action, enable)).status, 200)
  assert.equal((await admin('/session')).data.user, null)
  assert.equal((await user('/stacks')).status, 200)
  assert.equal((await guest('/session')).data.demoEnabled, true)
  assert.equal((await guest('/login', { demoRole: 'custom' })).status, 400)
  const visitors = new Map()
  for (const demoRole of demoRoles) {
    const call = client()
    const auth = (await call('/login', { demoRole })).data
    assert.equal(auth.demoEnabled, true)
    assert.equal(auth.demo, true)
    assert.equal(auth.localDemo, false)
    assert.equal(auth.user.role, demoRole)
    visitors.set(demoRole, call)
  }
  const practice = visitors.get('admin')
  assert.equal((await practice(action, { enabled: false })).status, 403)
  assert.equal((await visitors.get('production')('/stacks')).status, 403)
  const real = await login('admin')
  assert.equal((await real(action, enable)).status, 409)
  assert.equal((await real('/session')).data.demo, false)
  assert.equal((await real(action, { enabled: false })).status, 200)
  assert.equal((await guest('/session')).data.demoEnabled, false)
  assert.equal((await real('/session')).data.user, null)
  assert.equal((await guest('/login', { demoRole: 'admin' })).status, 403)
  for (const visitor of visitors.values()) {
    assert.equal((await visitor('/session')).data.user, null)
    assert.equal((await visitor('/users')).status, 401)
  }
  assert.equal((await user('/stacks')).status, 200)
  assert.deepEqual(
    db
      .prepare("SELECT action FROM operation_log WHERE action LIKE '%演示模式' ORDER BY id")
      .all()
      .map((x) => x.action),
    ['开启演示模式', '关闭演示模式']
  )
  assert.equal((await (await login('admin'))(action, enable)).status, 200)
  assert.equal((await practice('/users')).status, 401)
  assert.equal((await practice('/login', { demoRole: 'admin' })).status, 200)
})

test('演示写入、导出、账号和日志彼此共享但与正式库隔离，预设岗位不会被访客禁用', async (t) => {
  const { client, login, db, keys } = await setup(t)
  const admin = await login('admin')
  const formal = await login('admin')
  const demoAccount = async (demoRole) => {
    const call = client()
    assert.equal((await call('/login', { demoRole })).status, 200)
    return call
  }
  const realRows = (await formal('/users')).data
  const keeper = realRows.find((x) => x.username === 'keeper')
  assert.equal((await formal('/users', { ...keeper, displayName: '正式库管' })).status, 200)
  assert.equal((await admin('/demo-mode', { enabled: true })).status, 200)
  const practice = await demoAccount('admin')
  const rows = (await practice('/users')).data
  assert.ok(!rows.some((x) => x.displayName === '正式库管'))
  const target = rows.find((x) => x.username === 'keeper')
  assert.equal((await practice('/users', { ...target, active: false })).status, 403)
  assert.equal((await practice('/users', { ...target, role: 'admin' })).status, 403)
  const rights = (await practice('/roles')).data.roles
  assert.ok(rights.every((x) => x.locked))
  assert.equal(
    (await practice('/roles', { ...rights.find((x) => x.code === 'keeper'), permissions: ['stockRead'] }))
      .status,
    403
  )
  const password = random()
  assert.equal((await practice('/reset-password', { id: target.id, password })).status, 200)
  assert.ok(
    matchPassword(
      keys.keeper,
      db.prepare("SELECT passwordHash FROM account WHERE username='keeper'").get().passwordHash
    )
  )
  const actor = await demoAccount('keeper')
  const read = await demoAccount('reader')
  const first = (await actor('/stacks')).data.find((x) => x.stack === 'TP-0031')
  const payload = { ...first, qty: 8, nonFifo: true, recipient: '练习人员', target: '练习线' }
  assert.equal((await actor('/outbounds', payload, { 'idempotency-key': random() })).status, 200)
  const getQty = async (call) =>
    (await call('/exports/warehouse')).data.stacks.find((x) => x.stack === first.stack).qty
  assert.equal(await getQty(read), first.qty - 8)
  assert.equal(await getQty(formal), first.qty)
  const logs = (await practice('/logs')).data
  assert.ok(logs.every((x) => !x.ip))
  assert.ok(!JSON.stringify(logs).includes('正式库管'))
  assert.ok(!(await formal('/logs')).data.some((x) => x.action === '重置密码'))
  assert.equal((await formal('/demo-mode', { enabled: false })).status, 200)
  assert.equal((await actor('/outbounds', payload, { 'idempotency-key': random() })).status, 401)
  assert.equal((await (await login('admin'))('/demo-mode', { enabled: true })).status, 200)
  assert.equal(await getQty(await demoAccount('reader')), first.qty)
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})

test('服务重启保留全站开关，练习数据和旧会话不带入新一轮，本机预览不能更改线上模式', async () => {
  const db = openDb()
  seed(db)
  demoPeople(db)
  db.prepare('UPDATE demo_setting SET enabled=1').run()
  const run = async (local, fn) => {
    const app = application(db, { demo: local })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    const call = (path, body, headers = {}) =>
      fetch(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { origin, 'content-type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined
      })
    try {
      await fn(call, origin)
    } finally {
      await new Promise((resolve) => server.close(resolve))
      app.locals.closeDemo()
    }
  }
  try {
    let cookie
    await run(false, async (call) => {
      const res = await call('login', { demoRole: 'admin' })
      assert.equal(res.status, 200)
      cookie = res.headers.get('set-cookie').split(';')[0]
      await res.json()
    })
    await run(false, async (call) => {
      const auth = await (await call('session', null, { cookie })).json()
      assert.equal(auth.demoEnabled, true)
      assert.equal(auth.user, null)
      assert.equal((await call('login', { demoRole: 'supervisor' })).status, 200)
    })
    db.prepare('UPDATE demo_setting SET enabled=0').run()
    await run(true, async (call, origin) => {
      const res = await call('login', { demoRole: 'admin' })
      const auth = await res.json()
      assert.equal(auth.localDemo, true)
      assert.equal(auth.demoEnabled, true)
      assert.equal(
        (
          await call(
            'demo-mode',
            { enabled: false },
            { cookie: res.headers.get('set-cookie').split(';')[0], 'x-csrf-token': auth.csrf }
          )
        ).status,
        403
      )
      // fetch 根据 URL 重写 Host，此处使用原生 HTTP 客户端验证本机访问限制。
      const status = await new Promise((resolve, reject) => {
        get(origin + '/api/session', { headers: { host: 'outside.example.org' } }, (res) => {
          res.resume()
          resolve(res.statusCode)
        }).on('error', reject)
      })
      assert.equal(status, 403)
    })
  } finally {
    db.close()
  }
})
