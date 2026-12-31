import { now, today } from './db.mjs'

export function products(db) {
  return db
    .prepare(
      `SELECT p.*, coalesce(sum(i.qty),0) qty FROM product p
    LEFT JOIN lot b ON b.product=p.code LEFT JOIN stack_item i ON b.batch=i.batch
    GROUP BY p.id ORDER BY p.code`
    )
    .all()
    .map((p) => ({ ...p, active: !!p.active }))
}
export function locations(db) {
  return db
    .prepare(
      `SELECT l.*, s.stack FROM location l LEFT JOIN stack s
    ON l.code=s.location AND s.present=1 ORDER BY l.code`
    )
    .all()
    .map((l) => ({ ...l, active: !!l.active }))
}

// 过滤前按整垛核算层数和容量，按整种半成品核算安全库存。
export function stacks(db, catalog = products(db)) {
  const low = new Set(catalog.filter((p) => p.active && p.qty < p.safetyStock).map((p) => p.code))
  const rows = db
    .prepare(
      `WITH present AS (
      SELECT stack, sum(layers) totalLayers, count(*) batchCount, sum(qty) totalQty FROM stack_item WHERE qty>0 GROUP BY stack
    ) SELECT s.stack,s.location,s.version,s.status,i.inboundAt,s.label,s.note,s.separator,s.height,s.weight,
      i.batch,i.qty,i.layers,i.piecesPerLayer,i.qty % i.piecesPerLayer AS topQty,
      p.code product,p.name,p.form,p.spec,p.color,p.unit,s.obstructionNote,b.productionDate,b.source,l.area,
      CAST(julianday(?) - julianday(substr(i.inboundAt,1,10)) AS INTEGER) AS age,
      a.totalLayers,a.batchCount,a.totalQty,l.maxLayers,l.maxHeight,l.maxWeight,l.capacity,
      EXISTS(SELECT 1 FROM inventory_txn t JOIN document d ON d.number=t.orderNo
        WHERE t.stack=s.stack AND d.kind='CK' AND NOT EXISTS(SELECT 1 FROM document v WHERE v.reversalOf=d.number)) partial,
      COALESCE((SELECT d.kind IN ('CK','PD') FROM inventory_txn t JOIN document d ON d.number=t.orderNo
        WHERE t.stack=s.stack AND d.kind IN ('CK','PD','RK') AND (t.change<>0 OR t.beforeLayers<>t.afterLayers)
        AND NOT EXISTS(SELECT 1 FROM document v WHERE v.reversalOf=d.number)
        ORDER BY t.rowid DESC LIMIT 1),0) estimated
      FROM stack s JOIN stack_item i USING(stack)
      JOIN lot b USING(batch) JOIN product p ON p.code=b.product
      JOIN location l ON l.code=s.location JOIN present a USING(stack)
      WHERE s.present=1 AND i.qty>0 ORDER BY i.inboundAt DESC,s.stack DESC,i.batch`
    )
    .all(today())
  return rows.map(
    ({ totalLayers, batchCount, totalQty, maxLayers, maxHeight, maxWeight, capacity, ...r }) => {
      const alerts = []
      if (totalLayers > maxLayers) alerts.push('超层')
      if (r.height > maxHeight) alerts.push('超高')
      if (r.weight > maxWeight) alerts.push('超重')
      if (totalQty > capacity) alerts.push('超容量')
      if (r.obstructionNote) alerts.push('占道')
      if (r.age >= 7 && r.status === '待包装') alerts.push('积压')
      if (!r.label) alerts.push('标签缺失')
      if (r.status !== '待包装') alerts.push(r.status)
      if (low.has(r.product)) alerts.push('低库存')
      if (batchCount > 1) alerts.push('混垛')
      return { ...r, partial: !!r.partial, estimated: !!r.estimated, mixed: batchCount > 1, alerts }
    }
  )
}
export function transactions(db) {
  return db
    .prepare(
      `SELECT t.txn, t.orderNo AS "order",d.kind,d.createdAt,d.operator,t.stack,t.batch,i.piecesPerLayer,
      b.product,b.productionDate,b.source,p.name,t.location,t.beforeQty,t.change,t.afterQty,t.beforeLayers,t.afterLayers,
      d.note,d.target,d.recipient,d.reviewer,d.reversalOf,(v.number IS NOT NULL) reversed
    FROM inventory_txn t JOIN document d ON d.number=t.orderNo JOIN lot b ON b.batch=t.batch JOIN product p ON p.code=b.product
    JOIN stack_item i ON i.stack=t.stack AND i.batch=t.batch
    LEFT JOIN document v ON v.reversalOf=t.orderNo ORDER BY d.createdAt DESC,t.rowid DESC`
    )
    .all()
    .map((t) => ({ ...t, reversed: !!t.reversed }))
}

export function snapshot(db) {
  const catalog = products(db)
  const current = stacks(db, catalog)
  const warnings = []
  for (const row of current) {
    for (const alert of row.alerts) {
      if (alert === '低库存') continue
      if (warnings.some((w) => w.alert === alert && w.stack === row.stack)) continue
      const description = {
        积压: '已暂存 ' + row.age + ' 天，建议优先领用',
        待检: '待确认检验结果，暂不可领用',
        暂停: '暂停领用，请核对现场状态',
        标签缺失: '补码后打印堆垛标签',
        占道: '现场报告占道，请安排清障并复核',
        混垛: '同一托盘有多个批次，领用前核对批次',
        超高: '堆高 ' + row.height + ' cm，需现场复核',
        超层: '当前层数已超出托盘位上限',
        超重: '当前重量已超出托盘位承重',
        超容量: '当前件数已超出托盘位容量'
      }[alert]
      warnings.push({
        alert,
        description,
        stack: row.stack,
        product: row.product,
        batch: row.batch,
        name: row.name,
        location: row.location
      })
    }
  }
  for (const p of catalog)
    if (p.active && p.qty < p.safetyStock) {
      warnings.push({
        alert: '低库存',
        product: p.code,
        name: p.name,
        description: '安全库存 ' + p.safetyStock + ' 件，还差 ' + (p.safetyStock - p.qty) + ' 件'
      })
    }
  return { generatedAt: now(), products: catalog, stacks: current, locations: locations(db), warnings }
}
export function csv(rows, columns) {
  // 导出自由文本时阻止电子表格将前导符号解释为公式。
  const quote = (value) => {
    const s = String(value ?? '')
    const text = typeof value === 'string' && /^[\s]*[+@=\-\t\r]/.test(s) ? "'" + s : s
    return '"' + text.replaceAll('"', '""') + '"'
  }
  return (
    '\uFEFF' +
    [columns.map(([label]) => label), ...rows.map((row) => columns.map(([, key]) => row[key]))]
      .map((values) => values.map(quote).join(','))
      .join('\r\n')
  )
}
export const exportsByType = {
  products: [
    products,
    [
      ['编码', 'code'],
      ['名称', 'name'],
      ['形态', 'form'],
      ['规格', 'spec'],
      ['在库量', 'qty'],
      ['安全库存', 'safetyStock'],
      ['单位', 'unit']
    ]
  ],
  stacks: [
    stacks,
    [
      ['堆垛号', 'stack'],
      ['位置', 'location'],
      ['编码', 'product'],
      ['名称', 'name'],
      ['批次', 'batch'],
      ['层数', 'layers'],
      ['每层件数', 'piecesPerLayer'],
      ['在库量', 'qty'],
      ['状态', 'status'],
      ['库龄', 'age'],
      ['转入时间', 'inboundAt']
    ]
  ],
  transactions: [
    transactions,
    [
      ['流水号', 'txn'],
      ['单据号', 'order'],
      ['时间', 'createdAt'],
      ['堆垛号', 'stack'],
      ['批次', 'batch'],
      ['半成品', 'name'],
      ['位置', 'location'],
      ['变动前', 'beforeQty'],
      ['变动量', 'change'],
      ['结存', 'afterQty'],
      ['去向', 'target'],
      ['操作人', 'operator'],
      ['备注', 'note']
    ]
  ]
}
