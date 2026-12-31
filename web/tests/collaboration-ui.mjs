import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import express from 'express'
import { application } from '../server/app.mjs'
import { openDb, random } from '../server/db.mjs'
import { seed, demoPeople } from '../server/seed.mjs'
import { transactions, stacks } from '../server/queries.mjs'

// 分岗位独立浏览器会话，所有写操作仅针对临时服务及内存库。
const db = openDb()
seed(db)
demoPeople(db)
const app = application(db, { demo: true })
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
app.use(express.static(dist))
app.get(/.*/, (_, res) => res.sendFile('index.html', { root: dist }))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
const errors = []
const click = (p, name) => p.getByRole('button', { name, exact: true }).last().click()
const text = (p, name) => p.getByText(name, { exact: true }).first()
const option = (p, name) =>
  p.locator('.el-select-dropdown__item:visible').filter({ hasText: name }).first().click()
const visit = (p, path) => p.goto(base + path, { waitUntil: 'domcontentloaded' })
const input = async (p, placeholder, value) => {
  const target = p.getByPlaceholder(placeholder, { exact: true })
  await target.fill(String(value))
  await target.blur()
}
const check = async (p, name) => {
  await p.waitForTimeout(320)
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 2, name + ' 页面横向溢出 ' + overflow + 'px')
  if (process.env.QA_DIR)
    await p.screenshot({ path: join(process.env.QA_DIR, 'team-' + name + '.png'), animations: 'disabled' })
}
const account = async (label, path, viewport = { width: 1366, height: 768 }) => {
  const p = await browser.newPage({ locale: 'zh-CN', viewport })
  p.setDefaultTimeout(7500)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname])
  })
  p.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 180))
  })
  await visit(p, '/login')
  await click(p, label)
  await p.waitForURL('**/' + path)
  return p
}
const formField = (p, label) =>
  p.locator('.el-form-item').filter({ hasText: label }).locator('.el-select').first()
const drawer = (p) => p.locator('.el-drawer:visible')
const outcome = async (p, button) => {
  await click(p, button)
  await click(p, '确认办理')
  await drawer(p).getByText('已通过', { exact: true }).first().waitFor()
}
const work = async (p, id) => {
  await visit(p, '/workflows?view=pending')
  const row = p.locator('.el-table__row').filter({ hasText: id })
  await click(row, '办理')
  await drawer(p).waitFor()
}
async function create(p, qty, inbound = false) {
  await visit(p, '/apply')
  await formField(p, '半成品').click()
  await option(p, 'BZP-JG-0001')
  await input(p, '请输入本次件数', qty)
  await input(p, inbound ? '例如涂装一线' : '例如包装二线', inbound ? '涂装一线' : '包装二线')
  if (inbound) await input(p, '留空由仓库收货时生成', 'LOT-QA-01')
  await check(p, inbound ? 'request' : 'packing')
  await click(p, '提交申请')
  await p.waitForURL('**/mine?id=*')
  await drawer(p).getByText('撤回申请').waitFor()
  return new URL(p.url()).searchParams.get('id')
}
const latest = () => db.prepare('SELECT id FROM workflow ORDER BY rowid DESC LIMIT 1').get().id
const line = () => stacks(db).find((r) => r.batch === 'LOT-QA-01')
const finished = (p) =>
  p.waitForFunction(
    () =>
      !document.querySelector('.el-dialog,.el-message-box') ||
      !Array.from(document.querySelectorAll('.el-dialog,.el-message-box')).some((e) => e.offsetWidth)
  )
try {
  const production = await account('生产车间', 'apply')
  const keeper = await account('库管员', 'overview', { width: 1280, height: 600 })
  const quality = await account('质检员', 'quality')
  const supervisor = await account('仓库主管', 'overview')
  const packing = await account('包装车间', 'apply')
  const admin = await account('管理员', 'overview')
  await click(keeper, '操作说明')
  await input(keeper, '搜索名词，例如盘点、红冲、FIFO', '红冲')
  await text(keeper, '红冲 / HC').waitFor()
  await check(keeper, 'guide')
  await keeper.keyboard.press('Escape')
  await drawer(keeper).waitFor({ state: 'hidden' })
  const receiving = await create(production, 22, true)
  assert.equal(line(), undefined)
  await visit(production, '/overview')
  await production.waitForURL('**/apply')
  await work(keeper, receiving)
  const panel = drawer(keeper)
  await formField(panel, '托盘位').click()
  await option(keeper, 'A1-01-04-01')
  await input(panel, '实测堆高', 55)
  await input(panel, '实测总重', 52)
  await formField(panel, '隔层材料').click()
  await option(keeper, '纸板')
  await input(panel, '请说明不满层等原因', '上层少两件')
  await check(keeper, 'receipt')
  await outcome(keeper, '确认收货')
  const r = line()
  assert.equal(r.qty, 22)
  assert.equal(r.status, '待检')
  await visit(production, '/messages')
  await text(production, receiving).click()
  await drawer(production).getByText('关联单据').waitFor()
  await check(production, 'notice')
  await visit(quality, '/quality')
  await text(quality, r.stack).waitFor()
  await check(quality, 'quality')
  await click(quality.locator('.el-table__row').filter({ hasText: r.stack }), '登记检验')
  await input(quality, '填写检验项目、发现的问题和处理意见', '表面及隔层完好')
  await click(quality, '登记结果')
  await click(quality, '确认登记')
  await finished(quality)
  assert.equal(line().status, '待包装')
  await visit(quality, '/quality?stack=' + r.stack + '&batch=' + r.batch)
  await input(quality, '填写检验项目、发现的问题和处理意见', '现场暂扣复查')
  await click(quality, '登记结果')
  await click(quality, '确认登记')
  await finished(quality)
  assert.equal(line().status, '暂停')
  await visit(quality, '/quality?stack=' + r.stack)
  await input(quality, '填写检验项目、发现的问题和处理意见', '复查完成，请放行')
  await click(quality, '提交复核')
  await click(quality, '确认提交')
  await finished(quality)
  assert.equal(line().status, '暂停')
  await work(supervisor, latest())
  await outcome(supervisor, '同意解除暂停')
  assert.equal(line().status, '待包装')
  console.log('生产申请、待检收货、独立通知、整垛质检和主管放行通过')
  await visit(keeper, '/inventory?stack=' + r.stack + '&item=' + r.batch)
  await click(keeper, '管理堆垛')
  await text(keeper, '同批追加').click()
  await input(keeper, '只填新增加的件数', 2)
  await input(keeper, '实测整垛高度', 55)
  await input(keeper, '实测整垛重量', 56)
  await check(keeper, 'append')
  await click(keeper, '确认追加')
  await click(keeper, '完成')
  assert.equal(line().qty, 24)
  const appended = transactions(db)[0]
  assert.equal(appended.change, 2)
  await visit(keeper, '/transactions?q=' + appended.order)
  await click(keeper, '详情')
  await click(keeper, '申请红冲')
  await input(keeper, '红冲原因', '追加登记重复')
  await click(keeper, '提交申请')
  await keeper
    .getByText(/红冲申请 SQ-.*已提交/)
    .first()
    .waitFor()
  assert.equal(line().qty, 24)
  await work(admin, latest())
  await outcome(admin, '确认红冲')
  assert.equal(line().qty, 22)
  assert.ok(transactions(db).find((t) => t.order === appended.order).reversed)
  console.log('同批追加及管理员红冲通过')
  const cancelled = await create(packing, 2)
  await click(packing, '撤回申请')
  await click(packing, '确认撤回')
  await text(drawer(packing), '已撤回').waitFor()
  assert.equal(latest(), cancelled)
  const rejected = await create(packing, 1)
  await work(keeper, rejected)
  await click(keeper, '驳回')
  await text(keeper, '请在处理意见中填写驳回原因。').waitFor()
  await input(keeper, '处理意见，驳回时请填写原因', '生产计划有变')
  await click(keeper, '驳回')
  await click(keeper, '确认驳回')
  await text(drawer(keeper), '已驳回').waitFor()
  const outgoing = await create(packing, 80)
  await work(keeper, outgoing)
  await check(keeper, 'outbound')
  await outcome(keeper, '确认发料')
  const tx = transactions(db).slice(0, 2)
  assert.deepEqual(
    tx.map((t) => [t.stack, t.change]),
    [
      ['TP-0031', -8],
      ['TP-0039', -72]
    ]
  )
  assert.ok(tx.every((t) => t.recipient === '包装车间' && t.target === '包装二线'))
  console.log('撤回、驳回和按生产日期跨垛发足 80 件通过')
  for (const scope of ['分区盘点', '全库盘点']) {
    await visit(keeper, '/stocktake')
    await text(keeper, scope).click()
    const first = keeper.locator('.wh-card .el-table__row').first()
    await first.waitFor()
    if (scope === '分区盘点') {
      await first.locator('input').first().fill('63')
      await first.locator('input').first().blur()
      await input(keeper, '整单盘点说明，可统一填写差异原因', '重复清点，少一件')
    } else await input(keeper, '整单盘点说明，可统一填写差异原因', '全库已逐行核对，特殊摆放与记录一致')
    await click(keeper, '剩余行均已核对一致')
    await click(keeper, '已核对，一致')
    await check(keeper, scope === '分区盘点' ? 'area' : 'all')
    await click(keeper, '提交复核')
    await click(keeper, '确认提交')
    await keeper.waitForURL('**/mine?id=*')
    const id = latest()
    const ledger = transactions(db).length
    await work(supervisor, id)
    await check(supervisor, scope === '分区盘点' ? 'area-review' : 'all-review')
    await outcome(supervisor, '通过盘点')
    const changed = scope === '分区盘点'
    assert.equal(transactions(db).length, ledger + (changed ? 1 : 0))
    if (changed) {
      assert.equal(transactions(db)[0].kind, 'PD')
      assert.equal(transactions(db)[0].change, -1)
    }
  }
  console.log('分区盘亏和全库无差异盘点通过')
  await visit(admin, '/roles')
  await click(admin, '新增角色')
  await input(admin, '例如夜班库管', '日班查库')
  await input(admin, '例如 night_keeper', 'shift_reader')
  await check(admin, 'role')
  await click(admin, '保存权限')
  await text(admin, '日班查库').waitFor()
  await visit(admin, '/users')
  await click(admin, '新增用户')
  const password = random()
  await input(admin, '3 至 32 位字母、数字、点、短横线或下划线', 'new_reader')
  await input(admin, '请输入姓名', '新查库员')
  await formField(admin.locator('.el-dialog'), '角色').click()
  await option(admin, '日班查库')
  await input(admin, '手动输入 10 至 128 位密码', password)
  await input(admin, '再次输入密码', password)
  await click(admin, '保存')
  await text(admin, '新查库员').waitFor()
  await check(admin, 'users')
  const custom = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  custom.setDefaultTimeout(6000)
  await visit(custom, '/login')
  await custom.locator('input').first().fill('new_reader')
  await custom.locator('input[type="password"]').fill(password)
  await custom.locator('button.el-button--primary').first().click()
  await custom.waitForURL('**/overview')
  await visit(custom, '/transactions')
  await custom.waitForURL('**/overview')
  await custom.locator('.donut svg').waitFor()
  assert.equal(
    await custom
      .locator('.menu-name')
      .filter({ hasText: /库存流水|库存盘点|库存报表|审批中心/ })
      .count(),
    0
  )
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  assert.deepEqual(errors, [])
  console.log('自建角色、分配用户、受限页面与最终完整性通过')
} finally {
  await browser.close()
  server.close()
  db.close()
}
