import { audit, now, nextNumber, requireThat, str, num, oneOf } from './db.mjs'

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

function newDocument(db, who, time, kind, info) {
  const order = nextNumber(db, kind, time)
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
  return order
}
function recordLine(db, order, time, row, before, after) {
  const txn = nextNumber(db, 'LS', time)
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
  return { order, stack: row.stack, batch: row.batch, qty: after.qty }
}
function record(db, who, time, kind, row, before, after, info) {
  const order = newDocument(db, who, time, kind, info)
  const receipt = recordLine(db, order, time, row, before, after)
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
  return receipt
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
export function validateLot(db, b, time) {
  const product = str(b.product, '半成品编码')
  requireThat(
    db.prepare('SELECT 1 FROM product WHERE code=? AND active=1').get(product),
    '半成品不存在或已停用'
  )
  const supplied = str(b.batch, '批次号', 40, true)
  const batch = supplied ? codeOrGenerate(db, supplied, 'LOT', time) : ''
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
  }
  return { product, productionDate: date, source, batch }
}

function registerLot(db, b, time) {
  const lot = validateLot(db, b, time)
  const batch = lot.batch || codeOrGenerate(db, '', 'LOT', time)
  db.prepare('INSERT INTO lot VALUES(?,?,?,?) ON CONFLICT(batch) DO NOTHING').run(
    batch,
    lot.product,
    lot.productionDate,
    lot.source
  )
  return batch
}

export function inbound(db, who, b, time = now(), applicationNote = '') {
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
  const placementNote = str(b.note, '备注', 300, true)
  const note = placementNote || applicationNote
  const state = {
    layers: num(b.layers, '层数', 1, 1000),
    qty: num(b.qty, '数量'),
    height: num(b.height, '堆高', 0.01, 10000, true),
    weight: num(b.weight, '重量', 0.01, 100000, true)
  }
  const pieces = num(b.piecesPerLayer, '每层件数')
  requireThat(
    state.layers * pieces === state.qty || placementNote,
    '数量与层数不符，请备注顶层不满或特殊摆放原因'
  )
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
  requireThat(row.status !== '暂停', '暂停中的堆垛不可追加')
  requireThat(b.confirmed === true, '混垛须先核对现场批次并确认')
  const batch = registerLot(db, { ...b, batch: b.newBatch, product: row.product }, time)
  requireThat(
    !db.prepare('SELECT 1 FROM stack_item WHERE stack=? AND batch=?').get(row.stack, batch),
    '原堆垛已有此批次，不能重复追加'
  )
  const added = num(b.layers, '追加层数')
  const qty = num(b.qty, '追加件数')
  const pieces = num(b.piecesPerLayer, '每层件数')
  requireThat(added * pieces >= qty, '追加层数不足以容纳本次件数')
  const height = num(b.height, '合垛后高度', row.height, 10000, true)
  const weight = num(b.weight, '合垛后重量', row.weight, 100000, true)
  requireThat(weight > row.weight, '合垛后整垛实测重量应大于原重量')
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

export function line(db, b) {
  const row = db
    .prepare(
      `SELECT s.*,i.batch,i.layers,i.piecesPerLayer,i.qty,l.product,l.productionDate,l.source,
    (SELECT coalesce(sum(qty),0) FROM stack_item WHERE stack=i.stack AND batch<>i.batch) otherQty,
    (SELECT coalesce(sum(layers),0) FROM stack_item WHERE stack=i.stack AND batch<>i.batch) otherLayers
    FROM stack s JOIN stack_item i USING(stack) JOIN lot l USING(batch) WHERE s.stack=? AND i.batch=?`
    )
    .get(str(b.stack, '堆垛号'), str(b.batch, '批次号'))
  requireThat(row, '未找到对应堆垛及批次', 404)
  return row
}

function validateChange(db, row, after) {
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
  return present
}

function updateStack(db, row, after, present) {
  const result = db
    .prepare('UPDATE stack SET height=?,weight=?,version=version+1,present=? WHERE stack=? AND version=?')
    .run(after.height, after.weight, Number(present), row.stack, row.version)
  requireThat(result.changes === 1, '堆垛已发生变动，请刷新后重试', 409)
}

function updateBatch(db, row, after) {
  const changed = db
    .prepare('UPDATE stack_item SET qty=?,layers=? WHERE stack=? AND batch=? AND qty=?')
    .run(after.qty, after.layers, row.stack, row.batch, row.qty)
  requireThat(changed.changes === 1, '库存数量已发生变化，请重新核对', 409)
}

function updateLine(db, row, after) {
  updateStack(db, row, after, validateChange(db, row, after))
  updateBatch(db, row, after)
}

export function appendSameLot(db, who, b, time = now()) {
  const row = line(db, b)
  requireThat(row.present && row.qty > 0 && row.version === b.version, '原堆垛已变化，请重新核对', 409)
  requireThat(row.status !== '暂停', '暂停中的堆垛不可追加')
  validateLot(db, row, time)
  for (const field of ['product', 'productionDate', 'source', 'piecesPerLayer', 'location']) {
    requireThat(
      b[field] == null || b[field] === row[field],
      '追加时半成品、批次资料、每层件数及位置必须与原垛一致'
    )
  }
  const qty = row.qty + num(b.qty, '追加件数')
  const expected = Math.ceil(qty / row.piecesPerLayer)
  const layers = num(b.layers ?? Math.max(expected, row.layers), '追加后本批总层数', row.layers, 1000)
  const note = str(b.note, '追加说明', 300, true)
  requireThat(layers >= expected, '本批层数不足以容纳追加后的件数')
  requireThat(layers === expected || note, '特殊摆放请注明追加后的层数差异')
  const after = {
    qty,
    layers,
    height: num(b.height, '追加后整垛高度', row.height, 10000, true),
    weight: num(b.weight, '追加后整垛重量', row.weight, 100000, true)
  }
  requireThat(after.weight > row.weight, '追加后整垛实测重量应大于原重量')
  updateLine(db, row, after)
  return record(db, who, time, 'RK', row, row, after, {
    note: ['同批追加', note].filter(Boolean).join(' · ')
  })
}

// 直接发料的首选垛和申请领用的多垛分配使用同一规则。
const eligible = `SELECT i.stack,i.batch,s.version,s.location,l.productionDate,i.qty AS available
    FROM stack_item i JOIN stack s USING(stack) JOIN lot l USING(batch)
    WHERE l.product=? AND s.present=1 AND i.qty>0 AND s.status='待包装'
    ORDER BY l.productionDate,i.inboundAt,i.stack,i.batch`

export function changeStock(db, who, b, kind, time = now()) {
  oneOf(kind, ['CK', 'PD'], '库存操作')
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
    const best = db.prepare(eligible + ' LIMIT 1').get(row.product)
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

function reversalState(db, b) {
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
  validateChange(db, row, after)
  return { order, prior, row, after }
}
export function reversalPreview(db, b) {
  const { order, prior, row } = reversalState(db, b)
  return {
    order,
    reason: str(b.reason, '红冲原因', 150),
    stack: row.stack,
    batch: row.batch,
    version: row.version,
    product: row.product,
    location: row.location,
    change: prior.change,
    kind: prior.kind,
    beforeQty: prior.beforeQty,
    afterQty: prior.afterQty
  }
}
export function reverse(db, who, b, time = now()) {
  requireThat(who.role === 'admin', '仅管理员可以红冲', 403)
  const { order, row, after } = reversalState(db, b)
  requireThat(row.version === b.version, '堆垛已变化，请重新核对后发起红冲', 409)
  updateLine(db, row, after)
  return record(db, who, time, 'HC', row, row, after, {
    reversalOf: order,
    note: '红冲 ' + order + ' · ' + str(b.reason, '红冲原因', 150)
  })
}

export function allocations(db, { product, qty }) {
  const candidates = db.prepare(eligible).all(product)
  const plan = []
  let need = qty
  for (const row of candidates) {
    if (!need) break
    const pick = Math.min(need, row.available)
    plan.push({ ...row, qty: pick })
    need -= pick
  }
  return plan
}

export function checkSupply(plan, qty) {
  const available = plan.reduce((total, item) => total + item.qty, 0)
  requireThat(available === qty, '现有可领 ' + available + ' 件，申请 ' + qty + ' 件，超过可用库存', 409)
}

export function fulfillOutbound(db, who, request, preview, time) {
  const payload = request.payload
  const plan = allocations(db, payload)
  checkSupply(plan, payload.qty)
  requireThat(
    Array.isArray(preview) &&
      plan.length === preview.length &&
      plan.every((row, i) => ['stack', 'batch', 'version', 'qty'].every((k) => row[k] === preview[i]?.[k])),
    '领用分配已变化，请刷新并重新核对推荐垛和领用量',
    409
  )
  // 同一实物垛可能有多个批次。先比对整份预览，再跟踪本次事务内已写过的版本。
  const versions = new Map()
  return plan.map((entry) => {
    const version = versions.get(entry.stack) ?? entry.version
    const receipt = changeStock(
      db,
      who,
      {
        ...entry,
        version,
        target: payload.target,
        recipient: request.applicant,
        note: payload.note
      },
      'CK',
      time
    )
    versions.set(entry.stack, version + 1)
    return receipt
  })
}

// 按托盘位版本复核整张盘点单，混垛中的不同批次统一计算最终体积与载荷。
export function planCount(db, body) {
  const scope = oneOf(body.scope ?? 'single', ['single', 'area', 'all'], '盘点范围')
  const area = scope === 'area' ? str(body.area, '分区', 16) : ''
  const note = str(body.note, '盘点说明', 300, true)
  const list = body.lines ?? [body]
  requireThat(Array.isArray(list) && list.length > 0, '请至少填写一条盘点明细')
  requireThat(scope !== 'single' || list.length === 1, '单垛盘点只允许一条明细')
  const groups = new Map()
  const seen = new Set()
  const lines = list.map((item) => {
    requireThat(item && typeof item === 'object' && !Array.isArray(item), '盘点明细格式不正确')
    const row = line(db, item)
    requireThat(
      row.present && row.qty > 0 && row.version === item.version,
      row.stack + ' 库存已变化，请重新盘点',
      409
    )
    const key = row.stack + ':' + row.batch
    requireThat(!seen.has(key), '同一堆垛及批次不可重复盘点')
    seen.add(key)
    const qty = num(item.qty, '实盘数量', 0)
    const layers = num(item.layers, '实盘层数', 0, 1000)
    const reason = str(item.note, '行说明', 300, true)
    requireThat((qty === 0) === (layers === 0), row.stack + ' 实盘层数与数量不一致')
    requireThat(qty === row.qty || reason || note, row.stack + ' 盘点有差异，请填写盘盈或盘亏原因')
    requireThat(layers === row.layers || reason || note, row.stack + ' 实盘层数有差异，请填写原因')
    requireThat(
      layers === Math.ceil(qty / row.piecesPerLayer) || reason || note,
      row.stack + ' 特殊摆放请填写备注'
    )
    if (!groups.has(row.stack))
      groups.set(row.stack, {
        original: {
          ...row,
          qty: row.qty + row.otherQty,
          layers: row.layers + row.otherLayers,
          otherQty: 0,
          otherLayers: 0
        },
        changes: []
      })
    if (qty !== row.qty || layers !== row.layers) groups.get(row.stack).changes.push({ row, qty, layers })
    return {
      stack: row.stack,
      batch: row.batch,
      version: row.version,
      product: row.product,
      location: row.location,
      qty,
      layers,
      piecesPerLayer: row.piecesPerLayer,
      beforeQty: row.qty,
      beforeLayers: row.layers,
      note: reason
    }
  })
  if (scope !== 'single') {
    const expected = db
      .prepare(
        `SELECT i.stack,i.batch FROM stack_item i JOIN stack s USING(stack)
      JOIN location l ON s.location=l.code WHERE s.present=1 AND i.qty>0 AND (?='' OR l.area=?)`
      )
      .all(area, area)
    requireThat(
      expected.length === seen.size && expected.every((x) => seen.has(x.stack + ':' + x.batch)),
      '盘点范围与当前库存不符，请重新载入全部明细后盘点',
      409
    )
  }
  for (const group of groups.values()) {
    const { original, changes } = group
    if (!changes.length) continue
    const qty = changes.reduce((total, x) => total + x.qty - x.row.qty, original.qty)
    const layers = changes.reduce((total, x) => total + x.layers - x.row.layers, original.layers)
    const after = {
      qty,
      layers,
      height: round((original.height * layers) / original.layers),
      weight: round((original.weight * qty) / original.qty)
    }
    group.after = after
    group.present = validateChange(db, original, after)
  }
  return { payload: { scope, area, note, lines }, groups }
}

export function fulfillCount(db, who, request, time) {
  const { payload, groups } = planCount(db, request.payload)
  const operator = { id: request.applicantId, displayName: request.applicant }
  const order = newDocument(db, operator, time, 'PD', {
    reviewer: who.displayName,
    note: [request.id, payload.note].filter(Boolean).join(' · ')
  })
  const receipts = []
  for (const { original, changes, after, present } of groups.values()) {
    if (!changes.length) continue
    updateStack(db, original, after, present)
    for (const { row, qty, layers } of changes) {
      const result = { ...after, qty, layers }
      updateBatch(db, row, result)
      receipts.push(recordLine(db, order, time, row, row, result))
    }
  }
  audit(
    db,
    who,
    '盘点复核',
    order,
    request.id + ' · 共 ' + payload.lines.length + ' 项，调整 ' + receipts.length + ' 项',
    time
  )
  return receipts.length ? receipts : [{ order, stack: '', batch: '', qty: 0 }]
}
