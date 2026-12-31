import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { periodCsv } from '../server/period.mjs'
import {
  aging,
  capacityByArea,
  health,
  movements,
  periodReport,
  positionUsage,
  productMix,
  recentDates,
  warningImpacts
} from '../src/insights.ts'

const date = '2026-01-04 10:55:00'
const product = { code: 'A', name: '锅体', active: true, qty: 50, safetyStock: 60 }
const loc = {
  code: 'A1-01-01-01',
  area: 'A1',
  active: true,
  stack: 'TP-1',
  capacity: 80,
  maxLayers: 4,
  maxHeight: 100,
  maxWeight: 120
}
const stack = {
  stack: 'TP-1',
  location: loc.code,
  product: 'A',
  status: '待包装',
  qty: 25,
  age: 8,
  layers: 2,
  batch: 'A001',
  label: 'TP-1',
  height: 105,
  weight: 60,
  alerts: ['积压', '超高', '混垛', '低库存'],
  estimated: true,
  inboundAt: '2025-12-27 00:00:00',
  productionDate: '2025-12-27'
}
const mixed = {
  ...stack,
  batch: 'A002',
  age: 3,
  inboundAt: '2026-01-01 00:00:00',
  alerts: ['超高', '混垛', '低库存']
}
const snapshot = {
  products: [product],
  stacks: [stack, mixed],
  generatedAt: date,
  locations: [
    loc,
    { ...loc, code: 'A1-01-01-02', stack: null },
    { ...loc, code: 'A1-01-01-03', stack: null, active: false }
  ],
  warnings: [
    { alert: '积压', stack: 'TP-1' },
    { alert: '低库存', product: 'A' },
    { alert: '超高', stack: 'TP-1' },
    { alert: '混垛', stack: 'TP-1' }
  ]
}
const base = { products: [], stacks: [], generatedAt: date, warnings: [], locations: [] }
const tx = (day, kind, change, reversed = false, code = 'A') => ({
  createdAt: day + ' 12:00:00',
  product: code,
  kind,
  change,
  reversed
})
const sample = [
  tx('2025-12-28', 'RK', 100),
  tx('2025-12-29', 'CK', -20, true),
  tx('2026-01-01', 'HC', 20),
  tx('2026-01-02', 'CK', -35),
  tx('2026-01-03', 'PD', -1),
  tx('2026-01-03', 'PD', 2),
  tx('2026-01-04', 'RK', 10)
]

test('混垛按件与层合计，整垛高度重量不重复，分区只计可用和占用位置', () => {
  const usage = positionUsage(loc, snapshot.stacks)
  assert.deepEqual(
    usage.map((u) => u.value),
    [50, 4, 105, 60]
  )
  assert.deepEqual(
    usage.map((u) => u.ratio),
    [62.5, 100, 105, 50]
  )
  assert.deepEqual(
    usage.map((u) => u.estimated),
    [false, false, true, true]
  )
  assert.deepEqual(
    usage.map((u) => u.exceeded),
    [false, false, true, false]
  )
  assert.deepEqual(capacityByArea(snapshot), [
    { area: 'A1', total: 2, occupied: 1, qty: 50, capacity: 160, free: 1, occupancy: 50, utilization: 31.3 }
  ])
  assert.ok(positionUsage(loc, []).every((u) => u.ratio === 0 && !u.estimated))
})

test('五维评分可重算，积压和批次统计按在库明细，安全和标签在混垛中去重', () => {
  const r = health(snapshot)
  assert.equal(r.safety, 1)
  assert.deepEqual(
    r.dimensions.map((d) => d.max),
    [30, 25, 15, 15, 15]
  )
  assert.deepEqual(
    r.dimensions.map((d) => d.loss),
    [30, 12.5, 2.5, 0, 0]
  )
  assert.equal(r.score, 55)
  assert.equal(r.grade, '存在较大风险')
  const age = aging(snapshot.stacks)
  assert.equal(age.meanAll, 5.5)
  assert.equal(age.mean, 8)
  assert.equal(age.qty, 25)
  assert.equal(age.batches, 2)
  assert.equal(age.share, 50)
  assert.equal(age.stacks, 1)
  assert.equal(age.agedBatches, 1)
  const rows = warningImpacts(snapshot)
  assert.deepEqual(
    rows.map((x) => [x.alert, x.qty, x.level]),
    [
      ['超高', 50, '紧急'],
      ['低库存', 10, '优先'],
      ['积压', 25, '关注'],
      ['混垛', 50, '关注']
    ]
  )
  const unlabelled = snapshot.stacks.map((s) => ({ ...s, label: '', status: '暂停' }))
  const held = health({ ...snapshot, stacks: unlabelled })
  assert.equal(held.hold, 50)
  assert.equal(held.unlabeled, 1)
  assert.equal(held.dimensions[3].loss, 15)
  assert.equal(held.dimensions[4].loss, 15)
  assert.equal(held.age.qty, 0)
})

test('零数据不评分，安全风险独立于高分，批次跨垛去重', () => {
  assert.equal(health(base).score, null)
  assert.equal(health(base).age.meanAll, null)
  assert.equal(health({ ...base, products: [{ ...product, qty: 0 }] }).shortfall, 60)
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ...stack,
    stack: 'TP-' + i,
    alerts: i === 0 ? ['占道'] : []
  }))
  const h = health({ ...base, stacks: rows })
  assert.equal(h.score, 99.7)
  assert.equal(h.grade, '优秀')
  assert.equal(h.safety, 1)
  assert.equal(h.age.batches, 1)
})

test('最近 7 / 14 天按业务日期跨年，剔除已红冲原单但保留账面实际变化', () => {
  assert.deepEqual(recentDates(date, 7), [
    '2025-12-29',
    '2025-12-30',
    '2025-12-31',
    '2026-01-01',
    '2026-01-02',
    '2026-01-03',
    '2026-01-04'
  ])
  const week = movements(sample, date, 7)
  const fortnight = movements(sample, date, 14)
  assert.equal(week.incoming, 10)
  assert.equal(week.outgoing, 35)
  assert.equal(week.actual, -24)
  assert.equal(week.net, -25)
  assert.equal(fortnight.actual, 76)
  assert.equal(fortnight.net, 75)
  assert.equal(week.days[0].actual, -20)
  assert.equal(week.days[3].actual, 20)
  assert.deepEqual(recentDates('', 7), [])
  const d = { ...snapshot, stacks: [stack, { ...mixed, status: '暂停' }] }
  const stats = productMix(d, week)[0]
  assert.equal(stats.ready, 25)
  assert.equal(stats.held, 25)
  assert.equal(stats.sample, 1)
  assert.equal(stats.coverage, 5)
  assert.equal(stats.shortage, 10)
  const noUsage = productMix(d, movements([], date, 7))[0]
  assert.equal(noUsage.coverage, null)
  const lean = movements([tx('2026-01-04', 'CK', -105)], date, 7)
  assert.equal(productMix(d, lean)[0].risk, '不足 3 天')
})

function testDb(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE product(code TEXT PRIMARY KEY,name TEXT);
    CREATE TABLE lot(batch TEXT PRIMARY KEY,product TEXT);
    CREATE TABLE document(number TEXT PRIMARY KEY,createdAt TEXT,kind TEXT);
    CREATE TABLE inventory_txn(orderNo TEXT,batch TEXT,change INTEGER);
    INSERT INTO product VALUES('A','锅体'),('B','=测试文本');
    INSERT INTO lot VALUES('LOT-1','A');
  `)
  for (const [i, row] of sample.entries()) {
    if (i !== 5) db.prepare('INSERT INTO document VALUES(?,?,?)').run(String(i), row.createdAt, row.kind)
    db.prepare('INSERT INTO inventory_txn VALUES(?,?,?)').run(i === 5 ? '4' : String(i), 'LOT-1', row.change)
  }
  return db
}
test('收发存 CSV 与界面一致，保留跨期红冲、同单多行盘点、无变动产品和汇总', (t) => {
  const db = testDb(t)
  const products = [product, { code: 'B', name: '=测试文本' }]
  for (const [from, to] of [
    ['2026-01-01', '2026-01-03'],
    ['2025-12-29', '2025-12-29'],
    [undefined, '2026-01-02'],
    ['2026-01-04', undefined],
    [undefined, undefined],
    ['2027-01-01', '2027-01-07']
  ]) {
    const table = periodReport(products, sample, from, to)
    const text = periodCsv(db, from, to)
    assert.ok(text.startsWith('\uFEFF'))
    assert.ok(text.includes("'=测试文本"))
    const lines = text.split('\r\n')
    assert.equal(lines.length, 4)
    for (const [index, row] of [...table.rows, table.total].entries()) {
      const values = lines[index + 1].slice(1, -1).split('","')
      assert.deepEqual(values.slice(0, 3), [from || '不限', to || '不限', row.code || '合计'])
      assert.deepEqual(values.slice(-5).map(Number), [
        row.opening,
        row.incoming,
        row.outgoing,
        row.adjustment,
        row.closing
      ])
      assert.equal(row.closing, row.opening + row.incoming - row.outgoing + row.adjustment)
    }
  }
  const daily = periodReport(products, sample, '2026-01-01', '2026-01-03')
  assert.deepEqual(daily.total, { opening: 80, incoming: 0, outgoing: 35, adjustment: 21, closing: 66 })
})
test('收发存导出拒绝无效日期、重复参数和倒置区间，接受闰日与缺省日期', (t) => {
  const db = testDb(t)
  for (const value of ['2026-02-29', '2026-12-32', '2026-1-01', '2026-01-01T12:00:00Z', ['2026-01-03'], {}]) {
    assert.throws(() => periodCsv(db, value), { statusCode: 400 })
    assert.throws(() => periodCsv(db, undefined, value), { statusCode: 400 })
  }
  assert.throws(() => periodCsv(db, '2026-01-02', '2026-01-01'), { statusCode: 400 })
  assert.ok(periodCsv(db, '2024-02-29', '').includes('合计'))
})
