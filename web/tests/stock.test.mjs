import test from 'node:test'
import assert from 'node:assert/strict'
import { openDb, today } from '../server/db.mjs'
import { seed } from '../server/seed.mjs'
import { post } from '../server/posting.mjs'
import { snapshot, stacks, transactions, products } from '../server/queries.mjs'
import { manage } from '../server/management.mjs'

function fixture(t) {
  const db = openDb()
  seed(db)
  t.after(() => db.close())
  const who = db.prepare('SELECT id,role,displayName FROM account WHERE role=?').get('admin')
  const op = (path, b, key = crypto.randomUUID()) => post(db, who, path, b, key)
  const keeper = db.prepare('SELECT id,role,displayName FROM account WHERE role=?').get('keeper')
  const request = (path, b) => post(db, keeper, path, b, crypto.randomUUID())
  const payload = {
    product: 'BZP-JG-0001',
    productionDate: today(-90),
    location: 'A1-01-04-01',
    source: '成型',
    separator: '蓝色保护布',
    qty: 72,
    layers: 6,
    piecesPerLayer: 12,
    height: 110,
    weight: 87,
    status: '待包装'
  }
  const incoming = (changes = {}) => op('inbounds', { ...payload, ...changes })
  return { db, who, op, incoming, payload, request }
}
const dest = { target: '包装一线', recipient: '李明' }
const inspect = (db, receipt) =>
  stacks(db).find((s) => s.stack === receipt.stack && s.batch === receipt.batch)

test('演示库含足量数据，每个半成品当前余量等于流水净额', (t) => {
  const { db } = fixture(t)
  const d = snapshot(db)
  assert.ok(
    d.products.length >= 8 &&
      d.locations.length >= 8 &&
      d.stacks.length >= 20 &&
      transactions(db).length >= 80
  )
  assert.equal(new Set(d.stacks.map((s) => s.stack)).size, d.locations.filter((l) => l.stack).length)
  for (const p of d.products)
    assert.equal(
      p.qty,
      transactions(db)
        .filter((x) => x.product === p.code)
        .reduce((sum, r) => sum + r.change, 0)
    )
  assert.ok(d.warnings.some((w) => w.alert === '低库存' && w.product === 'BZP-GG-0009'))
})
test('72 件转入，领 17，拒绝超领，盘点到 53，清垛后可复用托盘位', (t) => {
  const { db, op, incoming, request } = fixture(t)
  const initial = incoming()
  assert.equal(initial.qty, 72)
  assert.throws(() => incoming(), /占用/)
  const picked = op('outbounds', { ...initial, ...dest, version: 1, qty: 17 })
  const item = inspect(db, picked)
  assert.deepEqual([picked.qty, item.layers, item.topQty, item.partial], [55, 5, 7, true])
  const before = transactions(db).length
  assert.throws(() => op('outbounds', { ...picked, ...dest, version: 2, qty: 56 }), /现有 55 件，申请 56 件/)
  assert.equal(transactions(db).length, before)
  const submitted = request('stocktakes', { ...picked, version: 2, qty: 53, layers: 5, note: '核实少 2 件' })
  assert.equal(submitted.status, 'pending')
  assert.equal(inspect(db, picked).qty, 55)
  const [count] = op('decisions', { id: submitted.id, action: 'approve' }).receipts
  assert.equal(transactions(db)[0].change, -2)
  assert.equal(inspect(db, count).topQty, 5)
  const finished = op('outbounds', { ...count, ...dest, version: 3, qty: 53 })
  assert.equal(finished.qty, 0)
  assert.equal(inspect(db, finished), undefined)
  assert.notEqual(incoming().stack, finished.stack)
})
test('重复提交返回原单，同键改量和过期版本均被拒绝', (t) => {
  const { db, op, incoming } = fixture(t)
  const row = incoming()
  const request = { ...row, ...dest, qty: 12, version: 1 }
  const a = op('outbounds', request, 'replay')
  const b = op('outbounds', request, 'replay')
  assert.deepEqual(a, b)
  assert.throws(() => op('outbounds', { ...request, qty: 10 }, 'replay'), /请求标识/)
  assert.throws(() => op('outbounds', request), /库存已变化/)
  assert.equal(inspect(db, row).qty, 60)
  assert.equal(inspect(db, row).partial, true)
  assert.equal(inspect(db, row).topQty, 0)
})
test('改选较晚批次必须确认，待检不可领取，停用产品可继续处理原库存', (t) => {
  const { db, who, op, incoming, payload } = fixture(t)
  incoming()
  const row = incoming({ location: 'A2-01-03-01', productionDate: today(-20) })
  const request = { ...row, ...dest, qty: 1, version: 1 }
  assert.throws(() => op('outbounds', request), /非先进先出/)
  const p = products(db).find((p) => p.code === row.product || p.code === payload.product)
  manage(db, who, 'products', { ...p, active: false })
  assert.throws(() => incoming({ location: 'A2-02-02-01' }), /停用/)
  op('outbounds', { ...request, nonFifo: true })
  assert.match(transactions(db)[0].note, /非先进先出/)
  const hold = stacks(db).find((s) => s.status === '待检')
  assert.throws(() => op('outbounds', { ...hold, ...dest, qty: 1 }), /不可领用/)
})
test('事务中途失败全部回滚，历史流水不可编辑或删除', (t) => {
  const { db, op, incoming } = fixture(t)
  const row = incoming()
  const before = transactions(db).length
  db.exec(
    "CREATE TRIGGER fail_for_test BEFORE INSERT ON inventory_txn BEGIN SELECT RAISE(ABORT,'模拟写入失败'); END"
  )
  assert.throws(() => op('outbounds', { ...row, ...dest, version: 1, qty: 5 }), /模拟写入失败/)
  assert.equal(inspect(db, row).qty, 72)
  assert.equal(transactions(db).length, before)
  assert.equal(db.prepare('SELECT count(*) n FROM document').get().n, before)
  assert.throws(() => db.exec('DELETE FROM inventory_txn'), /不可删除/)
  assert.throws(() => db.exec('UPDATE inventory_txn SET afterQty=0'), /不可修改/)
})
test('红冲需管理员且不得重复，已动用的转入不能回退', (t) => {
  const { db, op, incoming, request } = fixture(t)
  const row = incoming()
  const picked = op('outbounds', { ...row, ...dest, version: 1, qty: 72 })
  assert.throws(() => op('reversals', { order: row.order, reason: '录入错误' }), /后续操作/)
  const submitted = request('reversals', { order: picked.order, reason: '领错批次' })
  assert.equal(submitted.status, 'pending')
  assert.equal(inspect(db, row), undefined)
  const [reversed] = op('decisions', { id: submitted.id, action: 'approve' }).receipts
  assert.equal(reversed.qty, 72)
  assert.equal(inspect(db, row).qty, 72)
  assert.throws(() => op('reversals', { order: picked.order, reason: '重复' }), /已红冲/)
})
test('限高限重、日期、手工合计、混垛分批核对', (t) => {
  const { db, op, incoming } = fixture(t)
  for (const [changes, reason] of [
    [{ height: 180 }, /超高/],
    [{ weight: 390 }, /超重/],
    [{ productionDate: today(1) }, /生产日期/],
    [{ qty: 70 }, /备注/]
  ]) {
    assert.throws(() => incoming(changes), reason)
  }
  const row = incoming({ qty: 70, note: '顶层少 2 件' })
  const mixed = op('mix', {
    ...row,
    version: 1,
    newBatch: '',
    source: '终检',
    productionDate: today(-20),
    confirmed: true,
    layers: 1,
    piecesPerLayer: 12,
    qty: 12,
    height: 125,
    weight: 110,
    note: '顶层独立批次'
  })
  assert.equal(inspect(db, row).mixed, true)
  op('outbounds', { ...row, ...dest, version: 2, qty: 70 })
  assert.equal(inspect(db, mixed).qty, 12)
  assert.equal(inspect(db, mixed).mixed, false)
  assert.throws(() => incoming(), /占用/)
})

test('登记占道、解除、移垛、补码与原单位置可追溯', (t) => {
  const { db, who, incoming, op, payload } = fixture(t)
  const row = incoming()
  const perform = (action, attrs = {}) => manage(db, who, 'stacks', { ...inspect(db, row), action, ...attrs })
  perform('登记占道', { reason: '实训示例，托盘越过黄线' })
  assert.ok(snapshot(db).warnings.some((w) => w.stack === row.stack && w.alert === '占道'))
  perform('解除占道', { reason: '已核实通道畅通' })
  assert.ok(!inspect(db, row).alerts.includes('占道'))
  const next = 'A2-01-03-01'
  perform('移垛', { location: next })
  perform('补码', { label: 'TAG-0179' })
  assert.equal(inspect(db, row).location, next)
  assert.equal(inspect(db, row).label, 'TAG-0179')
  assert.equal(snapshot(db).locations.find((l) => l.code === payload.location).stack, null)
  assert.equal(transactions(db).find((r) => r.order === row.order).location, payload.location)
  assert.equal(db.prepare('SELECT count(*) n FROM operation_log WHERE subject=?').get(row.stack).n, 4)
  op('outbounds', { ...inspect(db, row), qty: 17, ...dest })
  assert.equal(transactions(db)[0].location, next)
  assert.equal(inspect(db, row).qty, 55)
})

test('同一批次多垛、盘点增层超限、清垛回补时原位置被占', (t) => {
  const { db, op, incoming } = fixture(t)
  const a = incoming()
  const b = incoming({ location: 'A2-01-03-01', batch: a.batch })
  assert.equal(stacks(db).filter((s) => s.batch === a.batch).length, 2)
  assert.throws(
    () => op('stocktakes', { ...a, qty: 72, layers: 9, reviewer: '复核员', version: 1, note: '层数复核' }),
    /超层/
  )
  const pick = op('outbounds', { ...a, ...dest, version: 1, qty: 72 })
  const replacement = incoming()
  assert.throws(() => op('reversals', { order: pick.order, reason: '回补' }), /占用/)
  assert.equal(inspect(db, replacement).qty, 72)
  assert.equal(inspect(db, b).qty, 72)
  assert.equal(inspect(db, a), undefined)
})
