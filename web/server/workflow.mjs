import { audit, now, nextNumber, requireThat, str, num, oneOf } from './db.mjs'
import { can, allow } from './access.mjs'
import {
  allocations,
  checkSupply,
  fulfillCount,
  fulfillOutbound,
  inbound,
  line,
  planCount,
  reversalPreview,
  reverse,
  validateLot
} from './workflow-stock.mjs'

const names = {
  inbound: '生产转入',
  outbound: '包装领用',
  stocktake: '库存盘点',
  quality: '质量检验',
  reversal: '单据红冲'
}

export function installWorkflow(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflow (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('inbound','outbound','stocktake','quality','reversal')),
      status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','cancelled')),
      createdAt TEXT NOT NULL, applicantId INTEGER NOT NULL REFERENCES account(id), applicant TEXT NOT NULL,
      payload TEXT NOT NULL CHECK(json_valid(payload)), receipts TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(receipts)),
      reviewedAt TEXT NOT NULL DEFAULT '', reviewerId INTEGER REFERENCES account(id), reviewer TEXT NOT NULL DEFAULT '',
      comment TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE INDEX IF NOT EXISTS workflow_actor ON workflow(applicantId, createdAt);
    CREATE INDEX IF NOT EXISTS workflow_pending ON workflow(kind, status);
    CREATE TABLE IF NOT EXISTS workflow_read (
      workflowId TEXT NOT NULL REFERENCES workflow(id), userId INTEGER NOT NULL REFERENCES account(id),
      status TEXT NOT NULL, readAt TEXT NOT NULL,
      PRIMARY KEY(workflowId,userId)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS workflow_no_delete BEFORE DELETE ON workflow
      BEGIN SELECT RAISE(ABORT,'申请记录不可删除'); END;
    CREATE TRIGGER IF NOT EXISTS workflow_closed BEFORE UPDATE ON workflow WHEN OLD.status <> 'pending'
      BEGIN SELECT RAISE(ABORT,'已处理申请不可修改'); END;
  `)
}

function handles(who, kind) {
  if (kind === 'reversal') return who.role === 'admin'
  if (kind === 'stocktake' || kind === 'quality') return can(who, 'review')
  return can(who, kind)
}

export function workflowAccess(who) {
  return [
    'workflowRead',
    'inbound',
    'outbound',
    'stocktake',
    'quality',
    'review',
    'reverse',
    'applyInbound',
    'applyOutbound'
  ].some((permission) => can(who, permission))
}

// 列表、详情和已读操作共享同一可见范围。查询车间的个人消息时，避免把其他岗位的全库盘点明细载入内存。
function queryWork(db, who, id) {
  const args = [who.id]
  const filters = []
  if (id !== undefined) {
    filters.push('w.id=?')
    args.push(id)
  }
  if (!can(who, 'workflowRead')) {
    const pending = Object.keys(names).filter((kind) => handles(who, kind))
    filters.push(`(w.applicantId=? OR w.reviewerId=? OR (w.kind='quality' AND ?)
      OR (w.status='pending' AND w.kind IN (SELECT value FROM json_each(?))))`)
    args.push(who.id, who.id, Number(can(who, 'quality')), JSON.stringify(pending))
  }
  const where = filters.length ? ' WHERE ' + filters.join(' AND ') : ''
  const query = db.prepare(
    `SELECT w.*,r.status AS readStatus FROM workflow w
    LEFT JOIN workflow_read r ON r.workflowId=w.id AND r.userId=?` +
      where +
      ' ORDER BY w.rowid DESC'
  )
  return id === undefined ? query.all(...args) : query.get(...args)
}

function formatWork(db, who, row) {
  const { readStatus, ...work } = row
  const mine = who.id === row.applicantId
  const canReview = row.status === 'pending' && !mine && handles(who, row.kind)
  const unread =
    readStatus !== row.status &&
    (canReview ||
      (mine &&
        row.reviewerId !== null &&
        row.reviewerId !== who.id &&
        ['approved', 'rejected'].includes(row.status)))
  const payload = JSON.parse(row.payload)
  const result = { ...work, payload, receipts: JSON.parse(row.receipts), canReview, mine, unread }
  if (canReview && row.kind === 'outbound') result.allocations = allocations(db, payload)
  return result
}

export function workflows(db, who) {
  requireThat(workflowAccess(who), '当前账号无权查看协同记录', 403)
  const items = queryWork(db, who).map((row) => formatWork(db, who, row))
  return {
    items,
    pending: items.filter((w) => w.canReview).length,
    unread: items.filter((w) => w.unread).length
  }
}

function getWork(db, who, id) {
  const row = queryWork(db, who, str(id, '申请号'))
  requireThat(row, '没有可访问的申请记录', 404)
  return formatWork(db, who, row)
}

function readMessages(db, who, body, time) {
  requireThat(Array.isArray(body.ids) && body.ids.length > 0, '请选择消息')
  const mark = db.prepare(`INSERT INTO workflow_read(workflowId,userId,status,readAt) VALUES(?,?,?,?)
     ON CONFLICT(workflowId,userId) DO UPDATE SET status=excluded.status,readAt=excluded.readAt`)
  for (const id of new Set(body.ids)) {
    const work = getWork(db, who, id)
    if (work.unread) mark.run(work.id, who.id, work.status, time)
  }
  return { ok: true }
}

function create(db, who, kind, payload, time, immediate = false) {
  const id = nextNumber(db, 'SQ', time)
  db.prepare(
    `INSERT INTO workflow(id,kind,status,createdAt,applicantId,applicant,payload,reviewedAt)
              VALUES(?,?,?,?,?,?,?,?)`
  ).run(
    id,
    kind,
    immediate ? 'approved' : 'pending',
    time,
    who.id,
    who.displayName,
    JSON.stringify(payload),
    immediate ? time : ''
  )
  audit(
    db,
    who,
    immediate ? '完成质检' : '提交' + names[kind] + '申请',
    id,
    payload.order || payload.stack || payload.product || '共 ' + payload.lines.length + ' 项',
    time
  )
  return getWork(db, who, id)
}

function requestTransfer(db, who, body, time) {
  const kind = oneOf(body.kind, ['inbound', 'outbound'], '申请类别')
  allow(who, kind === 'inbound' ? 'applyInbound' : 'applyOutbound')
  const qty = num(body.qty, '申请件数')
  const note = str(body.note, '申请说明', 300, true)
  if (kind === 'inbound') {
    return create(db, who, kind, { ...validateLot(db, body, time), qty, note }, time)
  }
  const product = str(body.product, '半成品编码')
  requireThat(db.prepare('SELECT 1 FROM product WHERE code=?').get(product), '半成品不存在')
  const payload = { product, qty, target: str(body.target, '包装线或去向', 80), note }
  checkSupply(allocations(db, payload), qty)
  return create(db, who, kind, payload, time)
}

function applyInspection(db, who, work, time) {
  const p = work.payload
  const changed = db
    .prepare(
      `UPDATE stack SET status=?,version=version+1
    WHERE stack=? AND version=? AND status=? AND present=1`
    )
    .run(p.status, p.stack, p.version, p.beforeStatus)
  requireThat(changed.changes === 1, '堆垛已发生变化，请重新检验', 409)
  audit(
    db,
    who,
    '整垛质检',
    p.stack,
    work.id + ' · ' + p.beforeStatus + ' → ' + p.status + ' · ' + p.note,
    time
  )
}

function inspect(db, who, body, time) {
  const row = line(db, body)
  requireThat(row.present && row.qty > 0 && row.version === body.version, '堆垛已发生变化，请重新检验', 409)
  const status = oneOf(body.status, ['待检', '待包装', '暂停'], '检验结论')
  const note = str(body.note, '检验说明', 300)
  const batches = db
    .prepare('SELECT batch,qty FROM stack_item WHERE stack=? AND qty>0 ORDER BY batch')
    .all(row.stack)
  const payload = {
    stack: row.stack,
    batch: row.batch,
    version: row.version,
    beforeStatus: row.status,
    status,
    note,
    product: row.product,
    location: row.location,
    qty: row.qty + row.otherQty,
    batches
  }
  const immediate = row.status !== '暂停' || status === '暂停'
  if (!immediate) {
    requireThat(
      !db
        .prepare(
          `SELECT 1 FROM workflow WHERE kind='quality' AND status='pending'
                     AND json_extract(payload,'$.stack')=? AND json_extract(payload,'$.version')=?`
        )
        .get(row.stack, row.version),
      '本垛已有待复核的解除暂停申请',
      409
    )
  }
  const work = create(db, who, 'quality', payload, time, immediate)
  if (immediate) applyInspection(db, who, work, time)
  return work
}

function requestReversal(db, who, body, time) {
  const payload = reversalPreview(db, body)
  requireThat(
    !db
      .prepare(
        `SELECT 1 FROM workflow WHERE kind='reversal' AND status='pending'
               AND json_extract(payload,'$.order')=?`
      )
      .get(payload.order),
    '该原单已有待审批的红冲申请',
    409
  )
  return create(db, who, 'reversal', payload, time)
}

function approve(db, who, work, body, time) {
  switch (work.kind) {
    case 'inbound': {
      const placement = body.placement
      requireThat(
        placement && typeof placement === 'object' && !Array.isArray(placement),
        '请核对收货后的堆垛和摆放信息'
      )
      // 车间申请说明可带入收货单，不能代替库管对现场不满层情况的说明。
      const receiving = { ...placement, ...work.payload, status: '待检', note: placement.note }
      return [inbound(db, who, receiving, time, work.payload.note)]
    }
    case 'outbound':
      return fulfillOutbound(db, who, work, body.allocations, time)
    case 'quality':
      applyInspection(db, who, work, time)
      return []
    case 'stocktake':
      return fulfillCount(db, who, work, time)
    case 'reversal':
      return [reverse(db, who, work.payload, time)]
    default:
      requireThat(false, '申请类别无效')
  }
}

function decide(db, who, body, time) {
  const work = getWork(db, who, body.id)
  const action = oneOf(body.action, ['approve', 'reject', 'cancel'], '处理操作')
  requireThat(work.status === 'pending', '该申请已处理，请刷新记录', 409)
  if (action === 'cancel') requireThat(work.mine, '仅申请人可撤回申请', 403)
  else requireThat(work.canReview, work.mine ? '申请人不能审核本人提交的申请' : '无权审核该申请', 403)
  const comment = str(body.comment, action === 'reject' ? '驳回原因' : '处理意见', 300, action !== 'reject')
  const receipts = action === 'approve' ? approve(db, who, work, body, time) : []
  const status = { approve: 'approved', reject: 'rejected', cancel: 'cancelled' }[action]
  const changed = db
    .prepare(
      `UPDATE workflow
      SET status=?,reviewerId=?,reviewer=?,reviewedAt=?,comment=?,receipts=?
      WHERE id=? AND status='pending'`
    )
    .run(status, who.id, who.displayName, time, comment, JSON.stringify(receipts), work.id)
  requireThat(changed.changes === 1, '申请已处理，请刷新记录', 409)
  const label = { approve: '通过', reject: '驳回', cancel: '撤回' }[action]
  const orders = [...new Set(receipts.map((r) => r.order))]
  audit(
    db,
    who,
    label + names[work.kind] + '申请',
    work.id,
    [...orders, comment].filter(Boolean).join(' · '),
    time
  )
  return getWork(db, who, work.id)
}

// 始终由 post() 在同一事务内调用，避免过账、操作日志和审批状态脱节。
export function processWorkflow(db, who, endpoint, body) {
  const time = now()
  switch (endpoint) {
    case 'applications':
      return requestTransfer(db, who, body, time)
    case 'decisions':
      return decide(db, who, body, time)
    case 'readings':
      return readMessages(db, who, body, time)
    case 'inspections':
      return inspect(db, who, body, time)
    case 'stocktakes':
      return create(db, who, 'stocktake', planCount(db, body).payload, time)
    case 'reversals':
      return requestReversal(db, who, body, time)
    default:
      requireThat(false, '未找到请求的操作', 404)
  }
}
