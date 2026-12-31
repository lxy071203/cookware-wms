import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDb, today } from '../server/db.mjs'
import { seed, demoPeople } from '../server/seed.mjs'
import { post } from '../server/posting.mjs'
import { installWorkflow, workflows } from '../server/workflow.mjs'
import { manage } from '../server/management.mjs'
import { locations, stacks, transactions } from '../server/queries.mjs'

const product = 'BZP-JG-0001'
const placement = {
  location: 'A1-01-04-01',
  qty: 48,
  layers: 4,
  piecesPerLayer: 12,
  separator: '纸板',
  height: 80,
  weight: 72
}
const delivery = { kind: 'inbound', product, qty: 48, source: '涂装', productionDate: today(-30) }
const pick = { kind: 'outbound', product, qty: 100, target: '包装一线' }
const statusCode = (code) => (e) => e.statusCode === code

function setup(t) {
  const db = openDb()
  seed(db)
  demoPeople(db)
  const actors = Object.fromEntries(
    db
      .prepare('SELECT id,role,displayName FROM account')
      .all()
      .map((a) => [a.role, a])
  )
  const call = (actor, endpoint, body, key = crypto.randomUUID()) =>
    post(db, typeof actor === 'string' ? actors[actor] : actor, endpoint, body, key)
  const list = (actor) => workflows(db, actors[actor])
  const view = (actor, id) => list(actor).items.find((r) => r.id === id)
  const row = (stack, batch) => stacks(db).find((r) => r.stack === stack && (!batch || r.batch === batch))
  const decide = (actor, { id }, extra = {}, key) =>
    call(actor, 'decisions', { id, action: 'approve', ...extra }, key)
  const bring = (changes = {}) =>
    call('keeper', 'inbounds', { ...delivery, ...placement, status: '待包装', ...changes })
  t.after(() => {
    try {
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
      assert.deepEqual(
        db
          .prepare(
            `SELECT i.stack, i.batch FROM stack_item i
        LEFT JOIN inventory_txn t USING(stack,batch) GROUP BY i.stack,i.batch HAVING i.qty<>coalesce(sum(t.change),0)`
          )
          .all(),
        []
      )
      assert.deepEqual(
        db
          .prepare(
            `SELECT s.stack FROM stack s JOIN stack_item i USING(stack)
        GROUP BY s.stack HAVING s.present<>(sum(i.qty)>0)`
          )
          .all(),
        []
      )
    } finally {
      db.close()
    }
  })
  return { db, actors, call, list, view, row, decide, bring }
}

test('岗位权限由服务器核对，停用单项授权后不能继续原操作', (t) => {
  const { actors, call, list } = setup(t)
  assert.throws(() => list('reader'), statusCode(403))
  for (const [actor, endpoint, body] of [
    ['reader', 'inbounds', {}],
    ['production', 'inbounds', {}],
    ['packing', 'outbounds', {}],
    ['production', 'applications', pick],
    ['packing', 'applications', delivery],
    ['quality', 'stocktakes', {}],
    ['keeper', 'inspections', {}],
    ['quality', 'reversals', {}],
    ['reader', 'readings', {}],
    ['reader', 'decisions', {}],
    ['production', 'appends', {}]
  ])
    assert.throws(() => call(actor, endpoint, body), statusCode(403))
  assert.throws(() => call({ ...actors.keeper, permissions: ['stockRead'] }, 'mix', {}), statusCode(403))
  assert.throws(() => call('keeper', 'unmapped', {}), statusCode(404))
})

test('生产申请在收货时才过账，申请数量不可被替换，默认待检；本人和经办人分别已读', (t) => {
  const { db, actors, call, list, view, row, decide } = setup(t)
  const baseline = transactions(db).length
  const pending = call('production', 'applications', delivery, 'apply-1')
  assert.equal(pending.mine, true)
  assert.equal(pending.status, 'pending')
  assert.deepEqual(call('production', 'applications', delivery, 'apply-1'), pending)
  assert.throws(
    () => call('production', 'applications', { ...delivery, qty: 24 }, 'apply-1'),
    statusCode(409)
  )
  assert.equal(list('keeper').pending, 1)
  assert.equal(list('keeper').unread, 1)
  assert.equal(list('production').unread, 0)
  assert.equal(list('packing').items.length, 0)
  assert.throws(() => call('packing', 'readings', { ids: [pending.id] }), statusCode(404))
  call('keeper', 'readings', { ids: [pending.id] })
  assert.equal(list('keeper').pending, 1)
  assert.equal(list('keeper').unread, 0)
  assert.equal(list('supervisor').unread, 1)
  assert.equal(transactions(db).length, baseline)
  assert.throws(() => decide('keeper', pending), /收货/)
  assert.throws(
    () => decide('keeper', pending, { placement: { ...placement, location: 'A1-01-01-01' } }),
    /占用/
  )
  assert.equal(view('production', pending.id).status, 'pending')
  const override = {
    placement: { ...placement, qty: 99, status: '待包装', product: '不采纳', source: '不采纳' }
  }
  const done = decide('keeper', pending, override, 'recv')
  assert.equal(done.status, 'approved')
  assert.equal(done.applicant, actors.production.displayName)
  assert.equal(done.reviewer, actors.keeper.displayName)
  assert.equal(done.receipts.length, 1)
  const [rk] = done.receipts
  const actual = row(rk.stack)
  assert.deepEqual(
    [actual.product, actual.source, actual.qty, actual.status],
    [product, delivery.source, delivery.qty, '待检']
  )
  assert.throws(
    () => call('keeper', 'outbounds', { ...actual, qty: 1, target: '一线', recipient: '领料人' }),
    /不可领用/
  )
  assert.deepEqual(decide('keeper', pending, override, 'recv'), done)
  assert.throws(() => decide('keeper', pending, override), statusCode(409))
  assert.equal(transactions(db).length, baseline + 1)
  assert.equal(list('production').unread, 1)
  call('production', 'readings', { ids: [pending.id] })
  assert.equal(list('production').unread, 0)
  assert.equal(list('keeper').pending, 0)
  installWorkflow(db)
  assert.equal(list('production').unread, 0)
  assert.equal(view('keeper', pending.id).receipts[0].order, rk.order)
  assert.throws(
    () => db.prepare("UPDATE workflow SET status='pending' WHERE id=?").run(pending.id),
    /不可修改/
  )
  assert.throws(() => db.prepare('DELETE FROM workflow WHERE id=?').run(pending.id), /不可删除/)
})

test('驳回必须说明，撤回限本人，申请人不能复核本人申请，结束的申请不产生新单据', (t) => {
  const { db, call, list, decide } = setup(t)
  const before = transactions(db).length
  const a = call('admin', 'applications', delivery)
  assert.throws(() => decide('admin', a, { placement }), statusCode(403))
  assert.throws(() => decide('admin', a, { action: 'reject', comment: '自己审核' }), statusCode(403))
  assert.throws(() => decide('keeper', a, { action: 'cancel' }), statusCode(403))
  assert.equal(decide('admin', a, { action: 'cancel' }).status, 'cancelled')
  assert.throws(() => decide('admin', a, { action: 'cancel' }), statusCode(409))
  const b = call('packing', 'applications', pick)
  assert.throws(() => decide('keeper', b, { action: 'reject', comment: ' ' }), /驳回原因/)
  const rejected = decide('keeper', b, { action: 'reject', comment: '工单已取消' })
  assert.equal(rejected.status, 'rejected')
  assert.equal(list('packing').items[0].comment, '工单已取消')
  assert.equal(list('packing').unread, 1)
  assert.equal(transactions(db).length, before)
})

test('整垛质检覆盖混垛两个批次，解禁到待检或待包装都需异人审批，过期申请不能生效', (t) => {
  const { db, actors, list, call, decide, row } = setup(t)
  const initial = stacks(db).find((r) => r.mixed)
  const inspect = (who, status) =>
    call(who, 'inspections', { ...row(initial.stack), status, note: '复查涂层' })
  const hold = inspect('quality', '暂停')
  assert.equal(hold.status, 'approved')
  assert.equal(hold.payload.batches.length, 2)
  assert.equal(
    hold.payload.qty,
    hold.payload.batches.reduce((n, b) => n + b.qty, 0)
  )
  assert.ok(
    stacks(db)
      .filter((r) => r.stack === initial.stack)
      .every((r) => r.status === '暂停')
  )
  const pending = inspect('quality', '待检')
  assert.equal(pending.status, 'pending')
  assert.equal(row(initial.stack).status, '暂停')
  assert.throws(() => inspect('quality', '待包装'), /已有待复核/)
  assert.throws(() => decide('quality', pending), statusCode(403))
  assert.throws(() => decide('keeper', pending), statusCode(404))
  decide('supervisor', pending)
  assert.equal(row(initial.stack).status, '待检')
  assert.equal(inspect('quality', '待包装').status, 'approved')
  assert.equal(row(initial.stack).status, '待包装')
  inspect('admin', '暂停')
  const release = inspect('admin', '待包装')
  assert.throws(() => decide('admin', release), statusCode(403))
  manage(db, actors.keeper, 'stacks', { ...row(initial.stack), action: '登记占道', reason: '现场变动' })
  assert.throws(() => decide('supervisor', release), statusCode(409))
  assert.equal(row(initial.stack).status, '暂停')
  assert.ok(list('quality').items.some((w) => w.id === release.id))
  assert.equal(list('production').items.length, 0)
  decide('supervisor', release, { action: 'reject', comment: '请按新位置复核' })
  const current = inspect('quality', '待包装')
  assert.equal(current.payload.beforeStatus, '暂停')
  decide('supervisor', current)
  assert.equal(row(initial.stack).status, '待包装')
})

test('跨垛 FIFO 领用严格校对预览，任一写入失败整单回滚，重试不重复扣减', (t) => {
  const { db, actors, call, decide, row, view } = setup(t)
  assert.throws(() => call('packing', 'applications', { ...pick, qty: 10000 }), /超过可用库存/)
  const request = call('packing', 'applications', pick)
  const { allocations } = view('keeper', request.id)
  assert.equal(request.allocations, undefined)
  assert.deepEqual(
    allocations.map(({ stack, qty }) => [stack, qty]),
    [
      ['TP-0039', 72],
      ['TP-0031', 28]
    ]
  )
  assert.throws(
    () => decide('keeper', request, { allocations: allocations.slice().reverse() }),
    statusCode(409)
  )
  const before = transactions(db).length
  db.exec(
    "CREATE TRIGGER fail_second BEFORE INSERT ON inventory_txn WHEN NEW.stack='TP-0031' BEGIN SELECT RAISE(ABORT,'模拟第二笔失败'); END"
  )
  assert.throws(() => decide('keeper', request, { allocations }, 'fulfill'), /模拟第二笔失败/)
  assert.equal(transactions(db).length, before)
  assert.equal(row('TP-0039').qty, 72)
  assert.equal(view('keeper', request.id).status, 'pending')
  db.exec('DROP TRIGGER fail_second')
  const result = decide('keeper', request, { allocations }, 'fulfill')
  assert.equal(result.receipts.length, 2)
  assert.deepEqual(decide('keeper', request, { allocations }, 'fulfill'), result)
  assert.throws(() => decide('keeper', request, { allocations }), statusCode(409))
  assert.equal(row('TP-0039'), undefined)
  assert.equal(row('TP-0031').qty, 44)
  assert.equal(transactions(db).length, before + 2)
  assert.ok(
    transactions(db)
      .slice(0, 2)
      .every((x) => x.kind === 'CK' && x.recipient === actors.packing.displayName && x.target === pick.target)
  )
})

test('两条申请竞争同一库存，预览失效必须重新确认，缺货保留待处理状态', (t) => {
  const { call, decide, view, row } = setup(t)
  const first = call('packing', 'applications', { ...pick, qty: 5 })
  const second = call('packing', 'applications', pick)
  const third = call('packing', 'applications', pick)
  const oldPreview = view('keeper', second.id).allocations
  decide('keeper', first, { allocations: view('keeper', first.id).allocations })
  assert.throws(() => decide('keeper', second, { allocations: oldPreview }), /分配已变化/)
  assert.equal(row('TP-0039').qty, 67)
  decide('keeper', second, { allocations: view('keeper', second.id).allocations })
  assert.throws(
    () => decide('keeper', third, { allocations: view('keeper', third.id).allocations }),
    /超过可用库存/
  )
  assert.equal(row('TP-0031').qty, 39)
  assert.equal(view('keeper', third.id).status, 'pending')
})

test('同一垛两个批次在一次领用中按先后扣减并释放托盘位', (t) => {
  const { db, call, view, decide, row } = setup(t)
  const mixed = stacks(db).find((s) => s.mixed)
  const quantity = stacks(db)
    .filter((s) => s.product === mixed.product && s.status === '待包装')
    .reduce((total, s) => total + s.qty, 0)
  const req = call('packing', 'applications', { ...pick, product: mixed.product, qty: quantity })
  const { allocations } = view('keeper', req.id)
  assert.equal(allocations.filter((x) => x.stack === mixed.stack).length, 2)
  decide('keeper', req, { allocations })
  assert.equal(row(mixed.stack), undefined)
  assert.equal(db.prepare('SELECT present FROM stack WHERE stack=?').get(mixed.stack).present, 0)
})

const countLine = ({ stack, batch, version, qty, layers }) => ({ stack, batch, version, qty, layers })

test('分区盘点复核整份范围，单垛不能自行复核，盘亏原因、重复行和新增入库均需处理', (t) => {
  const { db, call, view, row, decide, bring } = setup(t)
  const initial = row('TP-0031')
  const diff = { ...countLine(initial), qty: 71, reviewer: '手工复核' }
  assert.throws(() => call('keeper', 'stocktakes', diff), /盘亏原因/)
  const pending = call('supervisor', 'stocktakes', { ...diff, note: '少一件' })
  assert.equal(pending.payload.lines[0].beforeQty, 72)
  assert.equal(pending.payload.lines[0].beforeLayers, 6)
  assert.equal(pending.payload.lines[0].location, initial.location)
  assert.equal(pending.payload.lines[0].product, initial.product)
  assert.throws(() => decide('supervisor', pending), statusCode(403))
  assert.equal(row('TP-0031').qty, 72)
  decide('supervisor', pending, { action: 'cancel' })
  const lines = stacks(db)
    .filter((r) => r.area === 'A1')
    .map(countLine)
  const area = { scope: 'area', area: 'A1', lines, note: '分区清点' }
  assert.throws(() => call('keeper', 'stocktakes', { ...area, lines: lines.slice(1) }), /盘点范围/)
  assert.throws(() => call('keeper', 'stocktakes', { ...area, lines: [...lines, lines[0]] }), /重复盘点/)
  const areaCount = call('keeper', 'stocktakes', area)
  bring()
  assert.throws(() => decide('supervisor', areaCount), /盘点范围/)
  assert.equal(view('keeper', areaCount.id).status, 'pending')
})

test('全库盘点合并计算混垛载荷，按一张 PD 多行记账，未变化行不写多余流水', (t) => {
  const { db, actors, call, decide, row, view } = setup(t)
  const live = stacks(db)
  const mixed = live.filter((s) => s.mixed).sort((a, b) => b.qty - a.qty)
  assert.equal(mixed.length, 2)
  const large = mixed[0],
    small = mixed[1]
  const base = transactions(db).length
  const lines = live.map(countLine)
  const a = lines.find((l) => l.batch === large.batch && l.stack === large.stack)
  const b = lines.find((l) => l.batch === small.batch && l.stack === small.stack)
  // 同垛先加三层再减三层。按行套用安全限制会错误地判定 6+3=9 超出 8 层。
  a.qty = large.qty - 36
  a.layers = large.layers - 3
  b.qty = small.qty + 36
  b.layers = small.layers + 3
  lines.sort((x, y) => Number(y === b) - Number(x === b))
  const third = lines.find((l) => l.stack === 'TP-0031')
  third.qty = 0
  third.layers = 0
  const submitted = call('keeper', 'stocktakes', {
    scope: 'all',
    lines,
    note: '批次归属核对，另有一垛已清空'
  })
  assert.equal(view('supervisor', submitted.id).payload.lines.length, live.length)
  assert.equal(transactions(db).length, base)
  const done = decide('supervisor', submitted)
  assert.equal(done.receipts.length, 3)
  assert.equal(new Set(done.receipts.map((r) => r.order)).size, 1)
  const changes = transactions(db).filter((x) => x.order === done.receipts[0].order)
  assert.equal(changes.length, 3)
  assert.ok(
    changes.every(
      (x) =>
        x.kind === 'PD' &&
        x.operator === actors.keeper.displayName &&
        x.reviewer === actors.supervisor.displayName
    )
  )
  assert.equal(
    changes.reduce((sum, x) => sum + x.change, 0),
    -72
  )
  assert.equal(row(large.stack, large.batch).qty, a.qty)
  assert.equal(row(large.stack, small.batch).qty, b.qty)
  assert.equal(row(large.stack).height, large.height)
  assert.equal(row(large.stack).weight, large.weight)
  assert.equal(row(large.stack).version, large.version + 1)
  assert.equal(row('TP-0031'), undefined)
  assert.equal(transactions(db).length, base + 3)
})

test('盘点无差异仍保留 PD；审批前库存变化要求重新清点，审批不能部分生效', (t) => {
  const { db, call, row, decide, view } = setup(t)
  const baseline = transactions(db).length
  const exact = call('keeper', 'stocktakes', { scope: 'all', lines: stacks(db).map(countLine) })
  const solved = decide('admin', exact)
  assert.match(solved.receipts[0].order, /^PD-/)
  assert.equal(transactions(db).length, baseline)
  const lines = stacks(db)
    .filter((r) => r.area === 'A1')
    .map(countLine)
  for (const l of lines) l.qty -= 1
  const count = call('keeper', 'stocktakes', { scope: 'area', area: 'A1', lines, note: '每垛抽样 1 件' })
  call('keeper', 'outbounds', {
    ...row('TP-0031'),
    target: '一线',
    recipient: '领用人',
    qty: 2,
    nonFifo: true
  })
  assert.throws(() => decide('supervisor', count), statusCode(409))
  assert.equal(view('keeper', count.id).status, 'pending')
  assert.equal(row('TP-0031').qty, 70)
  assert.equal(row('TP-0032').qty, 35)
  assert.equal(transactions(db).length, baseline + 1)
})

test('同批追加从原顶层继续，校验货品、版本、实测值、容量和停用状态，回退只冲销新增量', (t) => {
  const { db, actors, row, call, bring, decide } = setup(t)
  const fresh = bring({ qty: 43, note: '顶层 7 件' })
  const original = row(fresh.stack)
  const request = {
    stack: fresh.stack,
    batch: fresh.batch,
    version: original.version,
    qty: 17,
    height: 103,
    weight: 95
  }
  const run = (mods, key) => call('keeper', 'appends', { ...request, ...mods }, key)
  for (const [mods, expected] of [
    [{ weight: original.weight }, /大于原重量/],
    [{ qty: 0 }, /追加件数/],
    [{ product: 'OTHER' }, /一致/],
    [{ productionDate: today() }, /一致/],
    [{ piecesPerLayer: 8 }, /一致/],
    [{ weight: 400 }, /超重/],
    [{ height: 200 }, /超高/],
    [{ layers: 9, note: '特殊摆放' }, /超层/],
    [{ qty: 150 }, /容量/],
    [{ version: 2 }, /变化/],
    [{ note: 'a'.repeat(301) }, /300/]
  ])
    assert.throws(() => run(mods), expected)
  const receipt = run({}, 'append')
  assert.deepEqual(run({}, 'append'), receipt)
  assert.notEqual(receipt.order, fresh.order)
  const current = row(fresh.stack)
  assert.deepEqual(
    [current.qty, current.layers, current.topQty, current.weight, current.height],
    [60, 5, 0, 95, 103]
  )
  assert.equal(current.inboundAt, original.inboundAt)
  assert.equal(current.estimated, false)
  assert.throws(() => run({}), statusCode(409))
  const txn = transactions(db).find((r) => r.order === receipt.order)
  assert.deepEqual([txn.kind, txn.beforeQty, txn.change, txn.afterQty], ['RK', 43, 17, 60])
  const req = call('keeper', 'reversals', { order: receipt.order, reason: '追加录入错误' })
  assert.throws(() => decide('supervisor', req), statusCode(403))
  assert.throws(() => call('keeper', 'reversals', { order: receipt.order, reason: '重复' }), statusCode(409))
  const hc = decide('admin', req)
  assert.equal(hc.receipts[0].qty, 43)
  assert.equal(row(fresh.stack).height, original.height)
  assert.equal(row(fresh.stack).weight, original.weight)
  const p = db.prepare('SELECT * FROM product WHERE code=?').get(product)
  manage(db, actors.admin, 'products', { ...p, active: false })
  assert.throws(() => run({ version: row(fresh.stack).version }), /停用/)
})

test('混垛追加时累计整垛层数，暂停不允许转入；红冲限另一管理员并复查库存版本', (t) => {
  const { db, call, row, decide, actors } = setup(t)
  const mixed = stacks(db).find((s) => s.mixed)
  const append = {
    stack: mixed.stack,
    batch: mixed.batch,
    version: mixed.version,
    qty: 36,
    height: 140,
    weight: 155
  }
  assert.throws(() => call('keeper', 'appends', append), /超层/)
  const receipt = call('keeper', 'appends', { ...append, qty: 12 })
  const existing = call('admin', 'reversals', { order: receipt.order, reason: '重新清点' })
  assert.throws(() => decide('admin', existing), statusCode(403))
  decide('admin', existing, { action: 'cancel' })
  const req = call('supervisor', 'reversals', { order: receipt.order, reason: '追加录入错误' })
  manage(db, actors.keeper, 'stacks', { ...row(mixed.stack), action: '登记占道', reason: '黄线' })
  assert.throws(() => decide('admin', req), statusCode(409))
  assert.equal(row(mixed.stack, mixed.batch).qty, mixed.qty + 12)
  call('quality', 'inspections', { ...row(mixed.stack), status: '暂停', note: '复检' })
  assert.throws(
    () => call('keeper', 'appends', { ...append, version: row(mixed.stack).version, qty: 12 }),
    /暂停/
  )
})

test('申请说明不能代替不满层的收货备注，收货失败不占位置或生成单据', (t) => {
  const { db, call, decide, view, row } = setup(t)
  const pending = call('production', 'applications', { ...delivery, qty: 45, note: '车间已交接' })
  const before = transactions(db).length
  assert.throws(() => decide('keeper', pending, { placement }), /顶层不满/)
  assert.equal(view('keeper', pending.id).status, 'pending')
  assert.equal(transactions(db).length, before)
  const done = decide('keeper', pending, { placement: { ...placement, note: '顶层放 9 件' } })
  assert.equal(row(done.receipts[0].stack).note, '顶层放 9 件')
  assert.equal(done.payload.note, '车间已交接')
})

test('混垛暂停后，库管不能改状态、追加同批或新批、发料；正常移垛、补码、清障和盘点保留整垛暂停', (t) => {
  const { db, actors, call, decide, row } = setup(t)
  const mixed = stacks(db).filter((s) => s.mixed)
  const { stack } = mixed[0]
  const baseline = transactions(db).length
  call('quality', 'inspections', { ...mixed[0], status: '暂停', note: '混垛表面异常' })
  const list = () => stacks(db).filter((s) => s.stack === stack)
  const action = (action, extra = {}) =>
    manage(db, actors.keeper, 'stacks', { ...row(stack), action, status: '待包装', ...extra })
  assert.throws(() => action('调整状态'), statusCode(403))
  assert.throws(
    () => call('keeper', 'inspections', { ...row(stack), status: '待包装', note: '复查' }),
    statusCode(403)
  )
  for (const batch of list()) {
    const add = { ...batch, status: '待包装', qty: 1, height: batch.height + 1, weight: batch.weight + 1 }
    assert.throws(() => call('keeper', 'appends', add), /暂停/)
    assert.throws(
      () =>
        call('keeper', 'mix', { ...add, newBatch: 'LOT-HOLD', layers: 1, confirmed: true, note: '独立层' }),
      /暂停/
    )
    assert.throws(
      () => call('keeper', 'outbounds', { ...add, recipient: '经办人', target: '包装线', nonFifo: true }),
      /不可领用/
    )
  }
  assert.equal(db.prepare("SELECT 1 FROM lot WHERE batch='LOT-HOLD'").get(), undefined)
  const release = call('quality', 'inspections', { ...row(stack), status: '待包装', note: '拟放行' })
  const initial = row(stack)
  const count = () =>
    call('keeper', 'stocktakes', {
      ...countLine(row(stack)),
      qty: initial.qty - 1,
      note: '盘亏 1 件',
      status: '待包装'
    })
  const stale = count()
  action('登记占道', { reason: '越过黄线' })
  assert.ok(list().every((s) => s.alerts.includes('占道') && s.status === '暂停'))
  action('解除占道', { reason: '现场已清理' })
  assert.ok(list().every((s) => !s.alerts.includes('占道') && s.status === '暂停'))
  action('登记占道', { reason: '需重新摆放' })
  action('移垛', { location: placement.location })
  action('补码', { label: 'HOLD-STACK' })
  assert.equal(list().length, 2)
  for (const s of list()) {
    assert.equal(s.version, initial.version + 5)
    assert.equal(s.location, placement.location)
    assert.equal(s.obstructionNote, '')
    assert.equal(s.status, '暂停')
    assert.equal(s.label, 'HOLD-STACK')
    assert.equal(s.qty, mixed.find((i) => i.batch === s.batch).qty)
  }
  assert.throws(() => decide('supervisor', release), statusCode(409))
  assert.throws(() => decide('supervisor', stale), statusCode(409))
  const current = count()
  assert.equal(transactions(db).length, baseline)
  const pd = decide('supervisor', current)
  assert.equal(row(stack, initial.batch).qty, initial.qty - 1)
  assert.ok(list().every((s) => s.status === '暂停'))
  assert.throws(
    () => call('keeper', 'reversals', { order: pd.receipts[0].order, reason: '撤销盘点' }),
    /只能红冲/
  )
})

test('跨垛领用遇占道或暂停必须重新核对，新分配跳过暂停垛，后续发料使待审盘点和红冲失效', (t) => {
  const { db, actors, call, decide, view, row, bring } = setup(t)
  const request = call('packing', 'applications', pick)
  const preview = () => view('keeper', request.id).allocations
  const previous = preview()
  const second = previous[1].stack
  const before = transactions(db).length
  manage(db, actors.keeper, 'stacks', { ...row(second), action: '登记占道', reason: '越线' })
  assert.throws(() => decide('keeper', request, { allocations: previous }), /分配已变化/)
  const checked = preview()
  assert.equal(checked[1].version, previous[1].version + 1)
  call('quality', 'inspections', { ...row(second), status: '暂停', note: '需复检' })
  assert.throws(() => decide('keeper', request, { allocations: checked }), /超过可用库存/)
  assert.equal(transactions(db).length, before)
  const replenished = bring({ productionDate: today() })
  const count = call('keeper', 'stocktakes', countLine(row(replenished.stack)))
  const reverse = call('keeper', 'reversals', { order: replenished.order, reason: '核对转入' })
  assert.throws(() => decide('keeper', request, { allocations: checked }), /分配已变化/)
  const updated = preview()
  assert.deepEqual(
    updated.map((x) => x.stack),
    [previous[0].stack, replenished.stack]
  )
  decide('keeper', request, { allocations: updated })
  assert.equal(row(previous[0].stack), undefined)
  assert.equal(row(replenished.stack).qty, 20)
  assert.equal(row(second).qty, 72)
  assert.equal(row(second).status, '暂停')
  assert.equal(row(second).obstructionNote, '越线')
  assert.throws(() => decide('supervisor', count), statusCode(409))
  assert.throws(() => decide('admin', reverse), statusCode(409))
  assert.equal(transactions(db).length, before + 3)
})

test('新增混垛批次校验总重和容量，红冲只撤该批并还原整垛实测值，保留原状态与占道信息', (t) => {
  const { db, actors, call, decide, row, bring } = setup(t)
  const { stack } = bring({ status: '待检' })
  manage(db, actors.keeper, 'stacks', { ...row(stack), action: '登记占道', reason: '待整理' })
  const original = row(stack)
  const add = {
    ...original,
    newBatch: 'LOT-SECOND',
    qty: 12,
    layers: 1,
    confirmed: true,
    height: 97,
    weight: 90,
    note: '加独立层'
  }
  assert.throws(() => call('keeper', 'mix', { ...add, weight: original.weight }), /大于原重量/)
  assert.throws(() => call('keeper', 'mix', { ...add, qty: 140, piecesPerLayer: 140 }), /超过托盘位容量/)
  const mixed = call('keeper', 'mix', add)
  assert.equal(row(stack).mixed, true)
  assert.equal(row(stack).weight, 90)
  assert.equal(row(stack).status, '待检')
  const request = call('keeper', 'reversals', { order: mixed.order, reason: '新增批次录错' })
  const reversed = decide('admin', request)
  assert.equal(row(stack, mixed.batch), undefined)
  const result = row(stack)
  assert.equal(result.mixed, false)
  for (const k of [
    'qty',
    'layers',
    'height',
    'weight',
    'status',
    'obstructionNote',
    'location',
    'label',
    'batch'
  ])
    assert.equal(result[k], original[k])
  assert.throws(
    () => call('keeper', 'reversals', { order: reversed.receipts[0].order, reason: '重复红冲' }),
    /只能红冲/
  )
})

test('清垛红冲审批时重新检查托盘位启用、承重与占用，不可覆盖后来的库存', (t) => {
  const { db, actors, call, decide, row, view, bring } = setup(t)
  const original = bring()
  const ck = call('keeper', 'outbounds', {
    ...row(original.stack),
    target: '包装线',
    recipient: '经办人',
    qty: original.qty
  })
  const reverse = call('keeper', 'reversals', { order: ck.order, reason: '领用单有误' })
  const loc = locations(db).find((l) => l.code === placement.location)
  const edit = (changes) => manage(db, actors.admin, 'locations', { ...loc, edit: true, ...changes })
  edit({ active: false })
  assert.throws(() => decide('admin', reverse), /停用/)
  edit({ maxWeight: 30 })
  assert.throws(() => decide('admin', reverse), /超重/)
  edit({})
  const replacement = bring()
  assert.throws(() => decide('admin', reverse), /占用/)
  assert.equal(row(original.stack), undefined)
  assert.equal(row(replacement.stack).qty, placement.qty)
  assert.equal(view('keeper', reverse.id).status, 'pending')
  assert.equal(transactions(db).find((r) => r.order === ck.order).reversed, false)
})
