import assert from 'node:assert/strict'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { chromium } from 'playwright-core'
import { application } from '../server/app.mjs'
import { openDb } from '../server/db.mjs'
import { seed } from '../server/seed.mjs'
import { snapshot, transactions } from '../server/queries.mjs'
import { periodCsv } from '../server/period.mjs'
import { health, movements, periodReport, signed, warningImpacts, urgency } from '../src/insights.ts'

// 仅使用进程内演示数据，不能接入本地或已部署的 WMS 实例。
const db = openDb()
seed(db)
const mixed = snapshot(db).stacks.find((s) => s.mixed)
assert.ok(mixed)
db.prepare('UPDATE location SET note = ? WHERE code = ?').run('黄线内靠右摆放', mixed.location)
db.prepare('UPDATE stack SET obstructionNote = ? WHERE stack = ?').run('外沿占用通道', mixed.stack)
const data = snapshot(db)
const ledger = transactions(db)
const calc = health(data)
const fmt = (n) => n.toLocaleString('zh-CN')
const week = movements(ledger, data.generatedAt, 7)
const fortnight = movements(ledger, data.generatedAt, 14)
const dist = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../dist/', import.meta.url))
const app = application(db, { demo: true })
app.use(express.static(dist))
app.get(/.*/, (req, res) => res.sendFile('index.html', { root: dist }))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const root = 'http://127.0.0.1:' + server.address().port
const issues = []
let browser
let page
const view = (width, height) => page.setViewportSize({ width, height })
const $ = (css) => page.locator(css)
const click = (name) => page.getByRole('button', { name, exact: true }).click()
const query = () => Object.fromEntries(new URL(page.url()).searchParams)
const ready = async (selector) => {
  await $(selector).first().waitFor()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )
}
async function go(path, selector) {
  await page.goto(root + path)
  await ready(selector)
}
async function login(name, restricted = false) {
  page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(8500)
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') issues.push(msg.text())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) issues.push(r.status() + ' ' + r.url())
  })
  page.on('request', (r) => {
    if (restricted && new URL(r.url()).pathname === '/api/transactions')
      issues.push('无流水权限请求了库存流水')
  })
  await page.goto(root + '/overview')
  await click(name)
  await ready('.donut svg')
}
async function verifyActivity(span) {
  await ready('.history svg')
  const text = await $('.history svg').textContent()
  for (const label of ['有效转入', '有效领用', '库存净变化', span.from.slice(5).replace('-', '/')])
    assert.ok(text.includes(label), '图表缺少 ' + label)
  assert.deepEqual(await $('.totals b').allInnerTexts(), [
    fmt(span.incoming),
    fmt(span.outgoing),
    signed(span.net),
    signed(span.actual)
  ])
  const sorted = [...span.usage].sort(([a, x], [b, y]) => y.qty - x.qty || a.localeCompare(b))
  assert.deepEqual(
    await $('.rank .title b').allInnerTexts(),
    sorted.map(([, item]) => fmt(item.qty) + ' 件')
  )
  return sorted[0][0]
}
async function verifyReport({ from = '', to = '' } = {}) {
  const report = periodReport(data.products, ledger, from, to)
  await ready('.period-table .el-table__row')
  await page.waitForFunction(() => !document.querySelector('.period-table .el-loading-mask'))
  const rows = await $('.period-table .el-table__row').evaluateAll((rows) =>
    rows.map((r) => [...r.querySelectorAll('td')].map((td) => td.innerText.trim()))
  )
  const expected = [...report.rows, { code: '合计', name: '', ...report.total }].map((r) => [
    r.code,
    r.name,
    ...[r.opening, r.incoming, r.outgoing, r.adjustment, r.closing].map(fmt)
  ])
  assert.deepEqual(rows, expected)
  assert.equal(
    await $('.export-period').getAttribute('href'),
    '/api/exports/period.csv' + (from ? '?from=' + from + '&to=' + to : '')
  )
}
async function verifyDownload({ from, to }) {
  const download = page.waitForEvent('download')
  await $('.export-period').click()
  const file = await download
  assert.equal(file.suggestedFilename(), 'period.csv')
  const chunks = []
  for await (const part of await file.createReadStream()) chunks.push(part)
  assert.equal(Buffer.concat(chunks).toString('utf8'), periodCsv(db, from, to))
}
async function verifyWarnings(filter) {
  const rows = data.warnings.filter(filter)
  await $('.panel-title')
    .getByText(rows.length + ' 项', { exact: true })
    .first()
    .waitFor()
  assert.equal(await $('.el-table__row').count(), rows.length)
  const actual = await $('.el-table__row td:first-child .el-tag').allInnerTexts()
  assert.deepEqual(
    actual,
    warningImpacts(data).flatMap((w) => rows.filter((r) => r.alert === w.alert).map(() => w.alert))
  )
}
async function verifyLayout(path, selector, fit = []) {
  await go(path, selector)
  const problems = await page.evaluate((fit) => {
    const errors = []
    if (document.documentElement.scrollWidth > innerWidth + 2) errors.push('页面横向溢出')
    for (const css of fit) {
      const box = document.querySelector(css)?.getBoundingClientRect()
      if (!box || !box.height || box.bottom > innerHeight + 1 || box.top < 0 || box.right > innerWidth + 1)
        errors.push(css + ' 超出视口，底部 ' + box?.bottom)
    }
    return errors
  }, fit)
  for (const p of problems) issues.push([page.viewportSize(), path, p])
}

try {
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  await login('管理员')
  assert.equal(await $('.insight-score strong').innerText(), calc.score + ' 分')
  await $('.insight-score').click()
  await page.waitForURL('**/insights')
  await ready('.factor')
  assert.equal(await $('.grade b').innerText(), String(calc.score))
  assert.equal(await $('.factor').count(), 5)
  assert.deepEqual(
    await $('.factor .amount').allInnerTexts(),
    calc.dimensions.map((d) => d.value + ' / ' + d.max)
  )
  await $('.formula summary').click()
  assert.equal(await $('.formula .rule:visible').count(), 5)
  await verifyActivity(week)
  await page.getByText('近 14 天', { exact: true }).click()
  const product = await verifyActivity(fortnight)
  await $('.rank').first().click()
  await ready('.el-table__row')
  const { from, to } = fortnight
  assert.deepEqual(query(), { from, to, product, kind: 'CK', valid: '1' })
  const used = ledger.filter(
    (r) =>
      !r.reversed &&
      r.kind === 'CK' &&
      r.product === product &&
      r.createdAt.slice(0, 10) >= from &&
      r.createdAt.slice(0, 10) <= to
  )
  assert.equal(await $('.el-table__row').count(), used.length)
  assert.deepEqual(
    await $('.el-table__row td:first-child button').allInnerTexts(),
    used.map((r) => r.order)
  )
  // 按图表的系列颜色点击真实 SVG 图元。库存净变化需包含当日盘点等调整。
  for (const [color, index, filters] of [
    ['#386ef2', 3, { kind: 'RK', valid: '1' }],
    ['#18b59e', 4, { kind: 'CK', valid: '1' }],
    ['#e19226', 5, {}]
  ]) {
    await go('/insights', '.history svg')
    await $('.history svg path[fill="' + color + '"]')
      .nth(index)
      .click()
    await page.waitForURL('**/transactions?*')
    assert.deepEqual(query(), { date: week.days[index].date, ...filters })
  }
  console.log('库存评分及明细、两种周期图表、三条系列点击、领用排行与有效流水匹配')

  await go('/insights', '.history svg')
  await $('.operations .link').click()
  await verifyReport(week)
  assert.deepEqual(query(), { tab: 'changes', from: week.from, to: week.to })
  await verifyDownload(week)
  await click('全部期间')
  await verifyReport()
  assert.deepEqual(query(), { tab: 'changes' })
  await click('近 14 天')
  await verifyReport(fortnight)
  assert.deepEqual(query(), { tab: 'changes', from, to })
  await page.reload()
  await verifyReport(fortnight)
  await verifyDownload(fortnight)
  await click('近 7 天')
  await verifyReport(week)
  const link = $('.period-table a').first()
  const code = await link.innerText()
  await link.click()
  await page.waitForURL('**/transactions?*')
  assert.deepEqual(query(), { from: week.from, to: week.to, product: code })
  await page.goBack()
  await verifyReport(week)
  await page.getByRole('tab', { name: '堆垛明细' }).click()
  await page.waitForURL((url) => url.searchParams.get('tab') === 'stacks')
  await page.getByRole('tab', { name: '收发存' }).click()
  await verifyReport(week)
  console.log('收发存日期切换、各行和合计、CSV 文件及流水下钻匹配')

  await go('/insights', '.factor')
  await $('.factor').first().click()
  await ready('.impact')
  assert.equal(query().level, '紧急')
  await verifyWarnings((w) => urgency(w.alert) === '紧急')
  const impacts = warningImpacts(data)
  assert.deepEqual(
    await $('.impact .muted').allInnerTexts(),
    impacts.map((i) => (i.low ? '短缺 ' : '涉及 ') + fmt(i.qty) + ' 件')
  )
  await $('.impact').filter({ hasText: '积压' }).click()
  await verifyWarnings((w) => w.alert === '积压')
  assert.deepEqual(query(), { alert: '积压' })
  await $('.priorities button').filter({ hasText: '优先' }).click()
  await verifyWarnings((w) => urgency(w.alert) === '优先')
  await click('重置')
  await verifyWarnings(() => true)
  await $('.impact').filter({ hasText: '占道' }).click()
  await verifyWarnings((w) => w.alert === '占道')
  await click('定位')
  await ready('.dimension')
  assert.equal(query().stack, mixed.stack)
  const batches = data.stacks.filter((s) => s.stack === mixed.stack)
  const loc = data.locations.find((l) => l.code === mixed.location)
  const qty = batches.reduce((n, s) => n + s.qty, 0)
  const layers = batches.reduce((n, s) => n + s.layers, 0)
  assert.deepEqual(await $('.dimension .measure span:nth-child(2)').allInnerTexts(), [
    qty + ' / ' + loc.capacity + ' 件',
    layers + ' / ' + loc.maxLayers + ' 层',
    mixed.height + ' / ' + loc.maxHeight + ' cm',
    mixed.weight + ' / ' + loc.maxWeight + ' kg'
  ])
  assert.ok((await $('.position-note').innerText()).includes(loc.note))
  assert.ok((await $('.limits').innerText()).includes('外沿占用通道'))
  const estimated = data.stacks.find((r) => r.estimated)
  await go('/map?location=' + estimated.location, '.dimension')
  assert.equal(await $('.dimension small').count(), 2)
  assert.match(await $('.limits').innerText(), /估算值，请现场复核/)
  console.log('预警优先级、类型和重置通过，混垛容量只计一次整垛堆高与重量，位置备注和估算标识可见')

  for (const [width, height] of [
    [1366, 625],
    [1280, 600],
    [1152, 648]
  ]) {
    await view(width, height)
    await verifyLayout('/overview', '.donut svg', ['.columns', '.timestamp', '.insight-score'])
    await verifyLayout('/map', '.blocks', ['.blocks'])
    await verifyLayout('/insights', '.history svg')
  }
  await view(390, 844)
  for (const [path, selector] of [
    ['/overview', '.donut svg'],
    ['/insights', '.history svg'],
    ['/reports?tab=changes', '.period-table .el-table__row'],
    ['/map', '.slot'],
    ['/warnings', '.impact']
  ])
    await verifyLayout(path, selector)
  await page.context().close()
  console.log('完成 3 组笔记本视口及 390 像素窄屏检查')

  // 测试库中模拟可查报表的岗位，不能查看人员、去向等流水信息。
  for (const exports of [true, false]) {
    const grants = ['stockRead', 'reports']
    if (exports) grants.push('export')
    db.prepare("UPDATE access_role SET permissions=? WHERE code='reader'").run(JSON.stringify(grants))
    await login('只读用户', true)
    await go('/insights', '.history svg')
    await verifyActivity(week)
    assert.equal(await $('a[href^="/transactions"], a[href^="/inbound"]').count(), 0)
    assert.ok((await $('.rank').first().getAttribute('href')).startsWith('/inventory?product='))
    await $('.operations .link').click()
    await ready('.period-table .el-table__row')
    assert.equal(await $('.period-table a').count(), 0)
    assert.equal(await $('a[href="/api/exports/warehouse"]').count(), 0)
    assert.equal(await $('.export-period').count(), Number(exports))
    if (exports) {
      await verifyDownload(week)
      await click('导出 CSV')
      await ready('.el-dropdown-menu a[href="/api/exports/stacks.csv"]')
      assert.equal(await $('a[href="/api/exports/transactions.csv"]').count(), 0)
    } else assert.equal(await $('a[download]').count(), 0)
    await go('/map?location=' + mixed.location, '.dimension')
    assert.equal(await $('.el-drawer').getByText('包装领用', { exact: true }).count(), 0)
    await page.context().close()
  }
  assert.deepEqual(issues, [])
  console.log('无流水权限、可导出与禁止导出岗位验证通过，页面和控制台无报错')
} finally {
  await browser?.close()
  server.close()
  db.close()
}
