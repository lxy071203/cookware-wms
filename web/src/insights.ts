import type { Location, Product, Stack, Txn } from './api'
import type { Overview, Warning } from './model'

export type Metric = Pick<Txn, 'kind' | 'change' | 'createdAt' | 'product' | 'reversed'>
export const percent = (n: number, base: number) => (base > 0 ? Math.round((n * 1000) / base) / 10 : 0)
export const signed = (n: number) => (n > 0 ? '+' : '') + n.toLocaleString('zh-CN')
export const quantity = (rows: Pick<Stack, 'qty'>[]) => rows.reduce((n, r) => n + r.qty, 0)
export const uniqueStacks = (rows: Pick<Stack, 'stack'>[]) => new Set(rows.map((r) => r.stack)).size
export const isSafety = (alert: string) => alert === '占道' || alert.startsWith('超')
export const urgency = (alert: string) =>
  isSafety(alert) ? '紧急' : ['标签缺失', '暂停', '低库存'].includes(alert) ? '优先' : '关注'
export const priority = [
  '占道',
  '超高',
  '超重',
  '超层',
  '超容量',
  '标签缺失',
  '暂停',
  '低库存',
  '积压',
  '待检',
  '混垛'
]
const order = (alert: string) => (priority.includes(alert) ? priority.indexOf(alert) : priority.length)
export const byUrgency = (a: Warning, b: Warning) => order(a.alert) - order(b.alert)
const activeTarget = (p: Product) => p.active && p.safetyStock > 0
const deficit = (p: Product) => (activeTarget(p) ? Math.max(0, p.safetyStock - p.qty) : 0)

export function warningImpacts(d: Overview) {
  const details = new Map<string, Stack[]>()
  for (const row of d.stacks) {
    for (const alert of row.alerts) {
      if (!details.has(alert)) details.set(alert, [])
      details.get(alert)!.push(row)
    }
  }
  const counts = new Map<string, number>()
  for (const w of d.warnings) counts.set(w.alert, (counts.get(w.alert) ?? 0) + 1)
  return Array.from(counts, ([alert, count]) => {
    const rows = details.get(alert) ?? []
    const low = alert === '低库存'
    const qty = low ? d.products.reduce((n, p) => n + deficit(p), 0) : quantity(rows)
    return { alert, count, low, qty, level: urgency(alert), stacks: uniqueStacks(rows) }
  }).sort((a, b) => order(a.alert) - order(b.alert))
}

export function positionUsage(loc: Location, rows: Stack[]) {
  // 混垛行的件数和层数按批次分别记录，堆高及重量是共用的整垛值。
  const first = rows[0]
  const estimated = !!first?.estimated
  return [
    { name: '件数', unit: '件', value: quantity(rows), max: loc.capacity, estimated: false },
    {
      name: '层数',
      unit: '层',
      value: rows.reduce((n, r) => n + r.layers, 0),
      max: loc.maxLayers,
      estimated: false
    },
    { name: '堆高', unit: 'cm', value: first?.height ?? 0, max: loc.maxHeight, estimated },
    { name: '重量', unit: 'kg', value: first?.weight ?? 0, max: loc.maxWeight, estimated }
  ].map((item) => ({ ...item, ratio: percent(item.value, item.max), exceeded: item.value > item.max }))
}

export function capacityByArea(d: Overview) {
  const byCode = new Map<string, number>()
  for (const item of d.stacks) byCode.set(item.location, (byCode.get(item.location) ?? 0) + item.qty)
  const totals = new Map<
    string,
    { area: string; occupied: number; total: number; qty: number; capacity: number }
  >()
  for (const loc of d.locations) {
    const area = totals.get(loc.area) ?? { area: loc.area, occupied: 0, total: 0, qty: 0, capacity: 0 }
    if (loc.active || loc.stack) {
      area.total++
      if (loc.stack) area.occupied++
      area.qty += byCode.get(loc.code) ?? 0
      area.capacity += loc.capacity
    }
    totals.set(loc.area, area)
  }
  return Array.from(totals.values(), (area) => ({
    ...area,
    free: area.total - area.occupied,
    occupancy: percent(area.occupied, area.total),
    utilization: percent(area.qty, area.capacity)
  })).sort(
    (a, b) => b.occupancy - a.occupancy || b.utilization - a.utilization || a.area.localeCompare(b.area)
  )
}

export function aging(rows: Stack[]) {
  const waiting = rows.filter((s) => s.status === '待包装')
  const aged = waiting
    .filter((s) => s.alerts.includes('积压'))
    .sort(
      (a, b) =>
        b.age - a.age ||
        a.productionDate.localeCompare(b.productionDate) ||
        a.inboundAt.localeCompare(b.inboundAt)
    )
  const total = quantity(rows)
  const qty = quantity(aged)
  const mean = (items: Stack[]) => {
    const base = quantity(items)
    if (!base) return null
    return Math.round((items.reduce((n, r) => n + r.qty * r.age, 0) * 10) / base) / 10
  }
  return {
    total,
    waiting: quantity(waiting),
    aged,
    qty,
    oldest: aged[0],
    mean: mean(aged),
    meanAll: mean(rows),
    share: percent(qty, total),
    shareWaiting: percent(qty, quantity(waiting)),
    late: quantity(aged.filter((s) => s.age >= 14)),
    stacks: uniqueStacks(aged),
    batches: new Set(rows.map((s) => s.batch)).size,
    agedBatches: new Set(aged.map((s) => s.batch)).size
  }
}

export function health(d: Overview) {
  const rows = d.stacks.filter((row) => row.qty > 0)
  const stacks = uniqueStacks(rows)
  const dangerous = rows.filter((row) => row.alerts.some(isSafety))
  const safety = uniqueStacks(dangerous)
  const unlabeled = uniqueStacks(rows.filter((r) => !r.label || r.alerts.includes('标签缺失')))
  const age = aging(rows)
  const hold = quantity(rows.filter((r) => r.status !== '待包装'))
  const threshold = d.products.filter(activeTarget).reduce((n, p) => n + p.safetyStock, 0)
  const shortfall = d.products.reduce((n, p) => n + deficit(p), 0)
  const dimensions = [
    {
      name: '堆放安全',
      max: 30,
      count: safety,
      base: stacks,
      rule: '超限或占道垛 / 在库垛',
      unit: '垛',
      href: '/warnings?level=紧急'
    },
    {
      name: '库存周转',
      max: 25,
      count: age.qty,
      base: age.waiting,
      rule: '满 7 天积压量 / 待包装量',
      unit: '件',
      href: '/inventory?alert=积压'
    },
    {
      name: '库存充足度',
      max: 15,
      count: shortfall,
      base: threshold,
      rule: '各品缺口之和 / 启用品安全库存',
      unit: '件',
      href: '/warnings?alert=低库存'
    },
    {
      name: '标签完整性',
      max: 15,
      count: unlabeled,
      base: stacks,
      rule: '缺签垛 / 在库垛',
      unit: '垛',
      href: '/warnings?alert=标签缺失'
    },
    {
      name: '质量状态',
      max: 15,
      count: hold,
      base: age.total,
      rule: '待检及暂停件数 / 在库件数',
      unit: '件',
      href: '/warnings?level=质检'
    }
  ].map((item) => {
    const loss = item.base
      ? Math.min(item.max, Math.round(((item.max * item.count) / item.base) * 10) / 10)
      : 0
    return { ...item, loss, value: Math.round((item.max - loss) * 10) / 10 }
  })
  const score = stacks ? Math.round(dimensions.reduce((n, d) => n + d.value, 0) * 10) / 10 : null
  const grade =
    score == null
      ? '暂无评分'
      : score >= 90
        ? '优秀'
        : score >= 80
          ? '良好'
          : score >= 60
            ? '需要关注'
            : '存在较大风险'
  return { dimensions, score, grade, safety, dangerous, unlabeled, age, hold, shortfall }
}

export function recentDates(generatedAt: string, length: number) {
  const last = Date.parse(generatedAt.slice(0, 10))
  if (!Number.isFinite(last) || !length) return []
  return Array.from({ length }, (_, i) =>
    new Date(last - (length - 1 - i) * 86400000).toISOString().slice(0, 10)
  )
}

export function movements(metrics: Metric[], generatedAt: string, length: number) {
  const days = recentDates(generatedAt, length)
  const dates = new Map(days.map((date) => [date, { date, incoming: 0, outgoing: 0, actual: 0 }]))
  const usage = new Map<string, { qty: number; days: Set<string> }>()
  let incoming = 0,
    outgoing = 0,
    actual = 0,
    posted = 0
  for (const t of metrics) {
    const date = t.createdAt.slice(0, 10)
    const day = dates.get(date)
    if (!day) continue
    posted++
    actual += t.change
    day.actual += t.change
    if (t.reversed) continue
    if (t.kind === 'RK') {
      day.incoming += t.change
      incoming += t.change
    } else if (t.kind === 'CK') {
      day.outgoing -= t.change
      outgoing -= t.change
      const item = usage.get(t.product) ?? { qty: 0, days: new Set<string>() }
      item.qty -= t.change
      item.days.add(date)
      usage.set(t.product, item)
    }
  }
  return {
    days: Array.from(dates.values()),
    from: days[0] || '',
    to: days.at(-1) || '',
    incoming,
    outgoing,
    net: incoming - outgoing,
    actual,
    usage,
    posted,
    length
  }
}

export function productMix(d: Overview, span: ReturnType<typeof movements>) {
  const groups = new Map<string, Stack[]>()
  for (const row of d.stacks) {
    if (!groups.has(row.product)) groups.set(row.product, [])
    groups.get(row.product)!.push(row)
  }
  const total = quantity(d.stacks)
  return d.products
    .map((p) => {
      const rows = groups.get(p.code) ?? []
      const held = quantity(rows.filter((r) => r.status === '待检' || r.status === '暂停'))
      const ready = quantity(rows.filter((r) => r.status === '待包装'))
      const aged = quantity(rows.filter((r) => r.alerts.includes('积压')))
      const picked = span.usage.get(p.code)
      const consumed = picked?.qty ?? 0
      const coverage = consumed > 0 && span.length ? (ready * span.length) / consumed : null
      const sample = picked?.days.size ?? 0
      const shortage = deficit(p)
      const risk = !p.active
        ? ''
        : ready === 0 && (consumed > 0 || shortage > 0 || held > 0)
          ? '暂无可领'
          : coverage != null && coverage < 3
            ? '不足 3 天'
            : shortage > 0
              ? '低于安全库存'
              : ready < p.safetyStock && held > 0
                ? '可领量偏低'
                : ''
      return {
        ...p,
        ready,
        held,
        aged,
        consumed,
        sample,
        shortage,
        coverage,
        risk,
        batches: new Set(rows.map((r) => r.batch)).size,
        share: percent(p.qty, total)
      }
    })
    .sort((a, b) => b.qty - a.qty || a.code.localeCompare(b.code))
}

export const periodColumns = {
  opening: '期初',
  incoming: '生产转入',
  outgoing: '包装领用',
  adjustment: '调整',
  closing: '期末'
} as const
const blank = () => ({ opening: 0, incoming: 0, outgoing: 0, adjustment: 0, closing: 0 })
export function periodReport(products: Product[], metrics: Metric[], first = '', last = '') {
  const byProduct = new Map(products.map((p) => [p.code, { code: p.code, name: p.name, ...blank() }]))
  const total = blank()
  for (const row of metrics) {
    const day = row.createdAt.slice(0, 10)
    const p = byProduct.get(row.product)
    if (!p || (last && day > last)) continue
    if (first && day < first) p.opening += row.change
    else if (row.kind === 'RK') p.incoming += row.change
    else if (row.kind === 'CK') p.outgoing -= row.change
    else p.adjustment += row.change
    p.closing += row.change
  }
  const rows = [...byProduct.values()]
  for (const item of rows) {
    for (const col of Object.keys(periodColumns) as (keyof typeof periodColumns)[]) total[col] += item[col]
  }
  return { rows, total }
}
