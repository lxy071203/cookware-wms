import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, random, matchPassword, today } from '../server/db.mjs'
import { seed } from '../server/seed.mjs'
import { snapshot, transactions } from '../server/queries.mjs'
import { setup } from './http-client.mjs'

test('旧版三角色库升级两次，账号、会话、日志、单据与库存保持一致', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wms-upgrade-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'fixture.sqlite')
  const saved = random(),
    sid = random(),
    csrf = random()
  let db = openDb(path)
  try {
    seed(db, { keeper: saved })
    const id = db.prepare("SELECT id FROM account WHERE username='keeper'").get().id
    db.prepare('INSERT INTO session VALUES(?,?,?,?)').run(sid, id, csrf, Date.now() + 60000)
    db.prepare(
      'INSERT INTO operation_log(userId,operator,createdAt,action,subject,detail) VALUES(?,?,?,?,?,?)'
    ).run(id, '测试库管', '2026-05-03 08:16:30', '登录', 'keeper', '')
    const counts = () =>
      ['account', 'document', 'inventory_txn', 'operation_log', 'stack_item'].map(
        (k) => db.prepare('SELECT count(*) n FROM ' + k).get().n
      )
    const before = counts()
    const ledger = transactions(db)
    const beforeQty = snapshot(db).stacks.map((r) => [r.stack, r.batch, r.qty, r.version])
    assert.equal(ledger.length, 88)
    // 用独立临时库复现升级前的账号表约束、审计和位置字段。
    db.exec(`PRAGMA foreign_keys=OFF;
 CREATE TABLE old_account(id INTEGER PRIMARY KEY,username TEXT NOT NULL UNIQUE COLLATE NOCASE,displayName TEXT NOT NULL,
 passwordHash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN('admin','reader','keeper')),active INTEGER NOT NULL DEFAULT 1) STRICT;
 INSERT INTO old_account SELECT id,username,displayName,passwordHash,role,active FROM account;
 DROP TABLE account; ALTER TABLE old_account RENAME TO account;
 ALTER TABLE operation_log DROP COLUMN ip; ALTER TABLE location DROP COLUMN note;
 DROP TABLE workflow_read; DROP TABLE workflow; DROP TABLE access_role;`)
    for (let i = 0; i < 2; i++) {
      db.close()
      db = openDb(path)
      assert.deepEqual(counts(), before)
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
      assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1)
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
      assert.deepEqual(transactions(db), ledger)
      assert.deepEqual(
        snapshot(db).stacks.map((r) => [r.stack, r.batch, r.qty, r.version]),
        beforeQty
      )
      const row = db.prepare('SELECT * FROM account WHERE id=?').get(id)
      assert.equal(row.role, 'keeper')
      assert.equal(row.lastLoginAt, '2026-05-03 08:16:30')
      assert.ok(matchPassword(saved, row.passwordHash))
      assert.equal(db.prepare('SELECT userId FROM session WHERE id=? AND csrf=?').get(sid, csrf).userId, id)
      assert.equal(db.prepare('SELECT count(*) n FROM access_role').get().n, 7)
      assert.equal(db.prepare('SELECT count(*) n FROM workflow').get().n, 0)
    }
  } finally {
    if (db.isOpen) db.close()
  }
})
test('角色变更立刻撤销旧会话，按菜单权限限制查询、导出和维护', async (t) => {
  const { login, client } = await setup(t)
  const admin = await login('admin'),
    keeper = await login('keeper'),
    reader = await login('reader')
  const directory = (await admin('/roles')).data
  assert.equal(directory.roles.length, 7)
  assert.deepEqual(
    directory.roles
      .filter((r) => r.locked)
      .map((r) => r.code)
      .sort(),
    ['admin', 'reader']
  )
  assert.equal((await keeper('/roles')).status, 403)
  assert.equal((await reader('/roles', {})).status, 403)
  for (const r of directory.roles.filter((r) => r.locked))
    assert.equal((await admin('/roles', { ...r, permissions: ['stockRead'] })).status, 400)
  const role = { create: true, code: 'planner', name: '计划员', permissions: ['reports', 'export'] }
  assert.equal((await admin('/roles', role)).status, 400)
  role.permissions.unshift('stockRead')
  assert.equal((await admin('/roles', role)).status, 200)
  assert.equal((await admin('/roles', role)).status, 409)
  const password = random(),
    account = client()
  const worker = { username: 'planning', displayName: '计划岗', active: true, role: role.code, password }
  assert.equal((await admin('/users', worker)).status, 200)
  assert.equal(
    (await account('/login', { username: worker.username, password })).data.user.roleName,
    role.name
  )
  const list = (await admin('/users')).data
  const saved = list.find((u) => u.username === worker.username)
  assert.ok(saved.createdAt && saved.lastLoginAt)
  assert.ok(list.every((u) => u.passwordHash === undefined))
  for (const path of [
    '/roles',
    '/logs',
    '/users',
    '/transactions',
    '/exports/transactions.csv',
    '/exports/warehouse',
    '/workflows',
    '/request-products'
  ])
    assert.equal((await account(path)).status, 403, path)
  for (const path of [
    '/appends',
    '/inspections',
    '/decisions',
    '/readings',
    '/applications',
    '/mix',
    '/users'
  ])
    assert.equal((await account(path, {})).status, 403, path)
  for (const path of ['/overview', '/exports/period.csv', '/exports/stacks.csv', '/metrics'])
    assert.equal((await account(path)).status, 200, path)
  const metrics = (await account('/metrics')).data
  assert.ok(metrics.length && metrics.every((m) => !('operator' in m) && !('note' in m) && !('order' in m)))
  const record = (await admin('/roles')).data.roles.find((r) => r.code === role.code)
  assert.equal(record.members, 1)
  const less = { ...record, permissions: ['stockRead'] }
  assert.equal((await admin('/roles', less)).status, 200)
  assert.equal((await admin('/roles', less)).status, 409)
  assert.equal((await account('/session')).data.user, null)
  assert.equal((await account('/login', { username: worker.username, password })).status, 200)
  assert.equal((await account('/exports/period.csv')).status, 403)
  assert.equal((await admin('/users', { ...saved, role: 'reader' })).status, 200)
  assert.equal((await account('/session')).data.user, null)
  const log = (await admin('/logs')).data
  assert.ok(log.some((l) => l.action === '更新角色' && l.subject === 'planner' && l.ip === '127.0.0.1'))
  assert.ok(!JSON.stringify(log).includes(password))
  const pos = (await admin('/locations')).data[0]
  const note = '临时库位说明，仅限系统内查看'
  assert.equal((await keeper('/locations', { ...pos, note, edit: true })).status, 200)
  assert.ok((await reader('/locations')).data.some((p) => p.note === note))
  assert.ok(!JSON.stringify((await reader('/exports/warehouse')).data).includes(note))
})
test('车间只读必要资料，审批按岗位分发，已读和审批相互独立', async (t) => {
  const { login } = await setup(t, ['production', 'packing', 'quality', 'supervisor'])
  const production = await login('production'),
    packing = await login('packing'),
    keeper = await login('keeper'),
    quality = await login('quality'),
    supervisor = await login('supervisor')
  for (const person of [packing, production]) {
    for (const path of [
      '/overview',
      '/locations',
      '/products',
      '/metrics',
      '/transactions',
      '/exports/warehouse',
      '/users'
    ])
      assert.equal((await person(path)).status, 403)
  }
  const products = (await production('/request-products')).data
  assert.ok(products.length && products.every((p) => !('qty' in p) && !('available' in p)))
  assert.ok((await packing('/request-products')).data.some((p) => p.available > 0))
  const post = (call, path, body, key = random()) => call('/' + path, body, { 'idempotency-key': key })
  const input = {
    kind: 'inbound',
    product: products[0].code,
    qty: 12,
    source: '涂装一线',
    productionDate: today()
  }
  assert.equal((await post(packing, 'applications', input)).status, 403)
  const key = random()
  const result = await post(production, 'applications', input, key)
  assert.equal(result.status, 200)
  const { id } = result.data
  assert.deepEqual((await post(production, 'applications', input, key)).data, result.data)
  assert.equal((await production('/workflows')).data.pending, 0)
  assert.equal((await packing('/workflows')).data.items.length, 0)
  assert.equal((await quality('/workflows')).data.items.length, 0)
  assert.equal((await keeper('/workflows')).data.unread, 1)
  assert.equal((await post(keeper, 'readings', { ids: [id] })).status, 200)
  assert.equal((await keeper('/workflows')).data.unread, 0)
  assert.equal((await keeper('/workflows')).data.pending, 1)
  assert.equal((await supervisor('/workflows')).data.unread, 1)
  const reject = { id, action: 'reject', comment: '请补充工序' }
  assert.equal((await post(production, 'decisions', reject)).status, 403)
  assert.equal((await post(keeper, 'decisions', reject)).status, 200)
  const mine = (await production('/workflows')).data
  assert.equal(mine.unread, 1)
  assert.equal(mine.items[0].comment, reject.comment)
  assert.equal((await post(production, 'readings', { ids: [id] })).status, 200)
  assert.equal((await production('/workflows')).data.unread, 0)
  assert.equal((await supervisor('/workflows')).data.pending, 0)
  assert.equal((await post(keeper, 'decisions', reject)).status, 409)
})
