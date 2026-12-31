import { createHash } from 'node:crypto'
import { atomic, audit, now, nextNumber, requireThat, str, num, oneOf } from './db.mjs'

const actions = { RK: '生产转入', CK: '包装领用', PD: '盘点调整', HC: '单据红冲' }
const empty = { qty: 0, layers: 0, height: 0, weight: 0 }
const round = (n) => Math.round(n * 100) / 100
function checkBounds(position, { qty, layers, height, weight }) {
  requireThat(qty <= position.capacity, '超过托盘位容量，最多 ' + position.capacity + ' 件')
  requireThat(layers <= position.maxLayers, '超层，最多允许 ' + position.maxLayers + ' 层')
  requireThat(height <= position.maxHeight, '超高，限高 ' + position.maxHeight + ' cm')
  requireThat(weight <= position.maxWeight, '超重，承重上限 ' + position.maxWeight + ' kg')
}
function findPosition(db, code) {
  const pos = db.prepare('SELECT * FROM location WHERE code=?').get(code)
  requireThat(pos && pos.active, '托盘位不存在或已停用')
  return pos
}

function record(db, who, time, kind, row, before, after, info) {
  const order = nextNumber(db, kind, time)
  const txn = nextNumber(db, 'LS', time)
  db.prepare('INSERT INTO document VALUES(?,?,?,?,?,?,?,?,?,?)').run(
    order,
    kind,
    time,
    who.id,
    who.displayName,
    info.note || '',
    info.target || '',
    info.recipient || '',
    info.reviewer || '',
    info.reversalOf || null
  )
  db.prepare('INSERT INTO inventory_txn VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
    txn,
    order,
    row.stack,
    row.batch,
    row.location,
    before.qty,
    after.qty - before.qty,
    after.qty,
    before.layers,
    after.layers,
    before.height,
    after.height,
    before.weight,
    after.weight
  )
  audit(
    db,
    who,
    actions[kind],
    order,
    row.stack +
      ' · ' +
      row.batch +
      ' · ' +
      before.qty +
      ' → ' +
      after.qty +
      ' 件' +
      (info.note ? ' · ' + info.note : ''),
    time
  )
  return { order, stack: row.stack, batch: row.batch, qty: after.qty }
}
function codeOrGenerate(db, value, type, time) {
  const pallet = type === 'TP'
  const exists = db.prepare(pallet ? 'SELECT 1 FROM stack WHERE stack=?' : 'SELECT 1 FROM lot WHERE batch=?')
  if (value) {
    const code = str(value, pallet ? '堆垛号' : '批次号', 40).toUpperCase()
    requireThat(/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(code), '编号仅允许英文字母、数字、点、短横线与下划线')
    return code
  }
  let n
  do n = nextNumber(db, type, pallet ? null : time, pallet ? 4 : 3)
  while (exists.get(n))
  return n
}
function registerLot(db, b, time) {
  const product = str(b.product, '半成品编码')
  requireThat(
    db.prepare('SELECT 1 FROM product WHERE code=? AND active=1').get(product),
    '半成品不存在或已停用'
  )
  const batch = codeOrGenerate(db, b.batch, 'LOT', time)
  const date = str(b.productionDate, '生产日期', 10)
  requireThat(
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date &&
      date <= time.slice(0, 10),
    '生产日期无效或晚于转入日期'
  )
  const source = str(b.source, '来源工序', 80)
  const lot = db.prepare('SELECT * FROM lot WHERE batch=?').get(batch)
  if (lot) {
    requireThat(
      lot.product === product && lot.productionDate === date && lot.source === source,
      '该批次已存在，半成品、生产日期和来源工序需完全一致'
    )
  } else db.prepare('INSERT INTO lot VALUES(?,?,?,?)').run(batch, product, date, source)
  return batch
}

export function inbound(db, who, b, time = now()) {
  const location = str(b.location, '托盘位')
  const pos = findPosition(db, location)
  requireThat(
    !db.prepare('SELECT 1 FROM stack WHERE location=? AND present=1').get(location),
    '该托盘位已被占用，请刷新后改选空位',
    409
  )
  const stack = codeOrGenerate(db, b.stack, 'TP', time)
  requireThat(
    !db.prepare('SELECT 1 FROM stack WHERE stack=?').get(stack),
    '堆垛号已存在，请更换或留空自动生成',
    409
  )
  const batch = registerLot(db, b, time)
  const note = str(b.note, '备注', 300, true)
  const state = {
    layers: num(b.layers, '层数', 1, 1000),
    qty: num(b.qty, '数量'),
    height: num(b.height, '堆高', 0.01, 10000, true),
    weight: num(b.weight, '重量', 0.01, 100000, true)
  }
  const pieces = num(b.piecesPerLayer, '每层件数')
  requireThat(state.layers * pieces === state.qty || note, '数量与层数不符，请备注顶层不满或特殊摆放原因')
  checkBounds(pos, state)
  const label = str(b.label, '标签号', 80, true) || stack
  requireThat(!db.prepare('SELECT 1 FROM stack WHERE label=?').get(label), '标签号已存在，请重新填写', 409)
  db.prepare(
    'INSERT INTO stack(stack,location,inboundAt,separator,height,weight,status,label,note) VALUES(?,?,?,?,?,?,?,?,?)'
  ).run(
    stack,
    location,
    time,
    str(b.separator, '隔层材料', 80),
    state.height,
    state.weight,
    oneOf(b.status, ['待包装', '待检', '暂停'], '状态'),
    label,
    note
  )
  db.prepare('INSERT INTO stack_item VALUES(?,?,?,?,?,?)').run(
    stack,
    batch,
    pieces,
    state.layers,
    state.qty,
    time
  )
  return record(db, who, time, 'RK', { stack, batch, location }, empty, state, { note })
}

// 现场确认后将另一批次登记到原堆垛，物理值按合垛后的实测值填写。
export function addBatch(db, who, b, time = now()) {
  const row = line(db, b)
  requireThat(row.present && row.version === b.version && row.qty > 0, '原堆垛已变化，请刷新', 409)
  requireThat(b.confirmed === true, '混垛须先核对现场批次并确认')
  const batch = registerLot(db, { ...b, batch: b.newBatch, product: row.product }, time)
  requireThat(
    !db.prepare('SELECT 1 FROM stack_item WHERE stack=? AND batch=?').get(row.stack, batch),
    '原堆垛已有此批次，不能重复追加'
  )
  const added = num(b.layers, '追加层数')
  const qty = num(b.qty, '追加件数')
  const pieces = num(b.piecesPerLayer, '每层件数')
  const height = num(b.height, '合垛后高度', row.height, 10000, true)
  const weight = num(b.weight, '合垛后重量', row.weight, 100000, true)
  const note = '混垛 · ' + str(b.note, '混垛说明', 200)
  checkBounds(findPosition(db, row.location), {
    height,
    weight,
    layers: row.layers + row.otherLayers + added,
    qty: row.qty + row.otherQty + qty
  })
  db.prepare('INSERT INTO stack_item VALUES(?,?,?,?,?,?)').run(row.stack, batch, pieces, added, qty, time)
  db.prepare('UPDATE stack SET version=version+1,height=?,weight=? WHERE stack=?').run(
    height,
    weight,
    row.stack
  )
  return record(
    db,
    who,
    time,
    'RK',
    { ...row, batch },
    { ...empty, height: row.height, weight: row.weight },
    { qty, layers: added, height, weight },
    { note }
  )
}

function line(db, b) {
  const row = db
    .prepare(
      `SELECT s.*,i.batch,i.layers,i.piecesPerLayer,i.qty,l.product,
    (SELECT coalesce(sum(qty),0) FROM stack_item WHERE stack=i.stack AND batch<>i.batch) otherQty,
    (SELECT coalesce(sum(layers),0) FROM stack_item WHERE stack=i.stack AND batch<>i.batch) otherLayers
    FROM stack s JOIN stack_item i USING(stack) JOIN lot l USING(batch) WHERE s.stack=? AND i.batch=?`
    )
    .get(str(b.stack, '堆垛号'), str(b.batch, '批次号'))
  requireThat(row, '未找到对应堆垛及批次', 404)
  return row
}

function updateLine(db, row, after) {
  const present = after.qty + row.otherQty > 0
  if (present && !row.present) {
    requireThat(
      !db.prepare('SELECT 1 FROM stack WHERE location=? AND present=1').get(row.location),
      '原托盘位已被其他堆垛占用，无法回补',
      409
    )
  }
  if (
    present &&
    (after.qty > row.qty ||
      after.layers > row.layers ||
      after.height > row.height ||
      after.weight > row.weight)
  ) {
    checkBounds(findPosition(db, row.location), {
      ...after,
      layers: after.layers + row.otherLayers,
      qty: after.qty + row.otherQty
    })
  }
  const result = db
    .prepare('UPDATE stack SET height=?,weight=?,version=version+1,present=? WHERE stack=? AND version=?')
    .run(after.height, after.weight, Number(present), row.stack, row.version)
  requireThat(result.changes === 1, '堆垛已发生变动，请刷新后重试', 409)
  const changed = db
    .prepare('UPDATE stack_item SET qty=?,layers=? WHERE stack=? AND batch=? AND qty=?')
    .run(after.qty, after.layers, row.stack, row.batch, row.qty)
  requireThat(changed.changes === 1, '库存数量已发生变化，请重新核对', 409)
}

function fifo(db, product) {
  return db
    .prepare(
      `SELECT i.stack,i.batch FROM stack_item i JOIN stack s USING(stack) JOIN lot l USING(batch)
    WHERE l.product=? AND s.present=1 AND i.qty>0 AND s.status='待包装'
    ORDER BY l.productionDate,i.inboundAt,i.stack,i.batch LIMIT 1`
    )
    .get(product)
}

export function changeStock(db, who, b, kind, time = now()) {
  const row = line(db, b)
  requireThat(
    row.present && row.qty > 0 && row.version === b.version,
    '库存已变化，请刷新后重新核对堆垛',
    409
  )
  const target = { note: str(b.note, '备注', 300, true) }
  let qty, layers
  if (kind === 'CK') {
    requireThat(row.status === '待包装', '该堆垛尚不可领用')
    const requested = num(b.qty, '领用数量')
    requireThat(row.qty >= requested, '现有 ' + row.qty + ' 件，申请 ' + requested + ' 件，超过可用库存', 409)
    const best = fifo(db, row.product)
    if (best.stack !== row.stack || best.batch !== row.batch) {
      requireThat(
        b.nonFifo === true,
        '非先进先出，请确认后重新提交。推荐 ' + best.stack + ' / ' + best.batch,
        409
      )
      target.note = ('非先进先出（推荐 ' + best.stack + ' / ' + best.batch + '） ' + target.note).trim()
    }
    target.recipient = str(b.recipient, '领用人')
    target.target = str(b.target, '包装线或去向', 80)
    qty = row.qty - requested
    layers = Math.ceil(qty / row.piecesPerLayer)
  } else {
    target.reviewer = str(b.reviewer, '复核人')
    qty = num(b.qty, '实盘数量', 0)
    layers = num(b.layers, '实盘层数', 0, 1000)
    requireThat((qty === 0) === (layers === 0), '实盘层数与数量不一致')
    requireThat(layers === Math.ceil(qty / row.piecesPerLayer) || target.note, '特殊摆放请填写备注')
  }
  // 不具备实时传感器。部分领用后的物理尺寸按层数和件数估算，界面标明估算口径。
  const after = {
    qty,
    layers,
    height: round((row.height * (layers + row.otherLayers)) / (row.layers + row.otherLayers)),
    weight: round((row.weight * (qty + row.otherQty)) / (row.qty + row.otherQty))
  }
  updateLine(db, row, after)
  return record(db, who, time, kind, row, row, after, target)
}

export function reverse(db, who, b) {
  requireThat(who.role === 'admin', '仅管理员可以红冲', 403)
  const order = str(b.order, '原单号')
  const prior = db
    .prepare('SELECT t.*,d.kind FROM document d JOIN inventory_txn t ON t.orderNo=d.number WHERE d.number=?')
    .get(order)
  requireThat(prior && ['RK', 'CK'].includes(prior.kind), '只能红冲已过账的转入或领用单')
  requireThat(!db.prepare('SELECT 1 FROM document WHERE reversalOf=?').get(order), '该单据已红冲', 409)
  const last = db
    .prepare('SELECT txn FROM inventory_txn WHERE stack=? ORDER BY rowid DESC LIMIT 1')
    .get(prior.stack)
  const row = line(db, prior)
  requireThat(
    last.txn === prior.txn &&
      row.qty === prior.afterQty &&
      row.layers === prior.afterLayers &&
      row.location === prior.location,
    '堆垛已有后续操作或位置改变，不能直接红冲',
    409
  )
  const after = {
    qty: prior.beforeQty,
    layers: prior.beforeLayers,
    height: prior.beforeHeight,
    weight: prior.beforeWeight
  }
  updateLine(db, row, after)
  return record(db, who, now(), 'HC', row, row, after, {
    reversalOf: order,
    note: '红冲 ' + order + ' · ' + str(b.reason, '红冲原因', 150)
  })
}

export function post(db, who, endpoint, body, key) {
  requireThat(who.role !== 'reader', '只读账号不能变更库存', 403)
  const id = str(key, '请求标识', 100)
  const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  return atomic(db, () => {
    const seen = db
      .prepare('SELECT * FROM request_record WHERE userId=? AND endpoint=? AND requestKey=?')
      .get(who.id, endpoint, id)
    if (seen) {
      requireThat(seen.digest === digest, '请求标识已使用，请重新核对后提交', 409)
      return JSON.parse(seen.receipt)
    }
    const receipt =
      endpoint === 'inbounds'
        ? inbound(db, who, body)
        : endpoint === 'mix'
          ? addBatch(db, who, body)
          : endpoint === 'reversals'
            ? reverse(db, who, body)
            : changeStock(db, who, body, endpoint === 'outbounds' ? 'CK' : 'PD')
    db.prepare('INSERT INTO request_record VALUES(?,?,?,?,?)').run(
      who.id,
      endpoint,
      id,
      digest,
      JSON.stringify(receipt)
    )
    return receipt
  })
}
