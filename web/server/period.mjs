import { requireThat } from './db.mjs'
import { csv } from './queries.mjs'

function dateBound(value, label) {
  if (value == null || value === '') return ''
  const valid =
    typeof value === 'string' &&
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  requireThat(valid, label + '须为有效的 YYYY-MM-DD 日期')
  return value
}

// 按记账日期计算，保留原单并在红冲发生当日计入调整，不能回写历史余额。
export function periodCsv(db, from, to) {
  const first = dateBound(from, '开始日期')
  const last = dateBound(to, '结束日期')
  requireThat(!first || !last || first <= last, '开始日期不能晚于结束日期')
  const rows = db
    .prepare(
      `
    WITH changes AS (
      SELECT b.product, substr(d.createdAt, 1, 10) day, d.kind, t.change delta
        FROM inventory_txn t
        JOIN document d ON d.number = t.orderNo
        JOIN lot b ON b.batch = t.batch
        WHERE substr(d.createdAt, 1, 10) <= :last
    )
    SELECT p.code, p.name,
           sum(CASE WHEN c.day < :first THEN c.delta ELSE 0 END) AS opening,
           sum(CASE WHEN c.day >= :first AND c.kind = 'RK' THEN c.delta ELSE 0 END) AS incoming,
           sum(CASE WHEN c.day >= :first AND c.kind = 'CK' THEN -c.delta ELSE 0 END) AS outgoing,
           sum(CASE WHEN c.day >= :first AND c.kind IN ('PD','HC') THEN c.delta ELSE 0 END) AS adjustment,
           coalesce(sum(c.delta), 0) AS closing
      FROM product p LEFT JOIN changes c ON c.product = p.code
     GROUP BY p.code, p.name ORDER BY p.code
  `
    )
    .all({ first: first || '0000-01-01', last: last || '9999-12-31' })
  const total = { code: '合计', name: '', opening: 0, incoming: 0, outgoing: 0, adjustment: 0, closing: 0 }
  for (const r of rows) {
    for (const col of ['opening', 'incoming', 'outgoing', 'adjustment', 'closing']) total[col] += r[col]
  }
  return csv(
    [...rows, total].map((r) => ({ ...r, from: first || '不限', to: last || '不限' })),
    [
      ['开始日期', 'from'],
      ['结束日期', 'to'],
      ['半成品编码', 'code'],
      ['名称', 'name'],
      ['期初', 'opening'],
      ['生产转入', 'incoming'],
      ['包装领用', 'outgoing'],
      ['调整', 'adjustment'],
      ['期末', 'closing']
    ]
  )
}
