import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import express from 'express'
import { application } from '../server/app.mjs'
import { openDb } from '../server/db.mjs'
import { seed, demoPeople } from '../server/seed.mjs'
import { transactions, stacks } from '../server/queries.mjs'

// 在内存数据库和临时端口运行，不改动使用中的演示库和正式库。
const db = openDb()
seed(db)
demoPeople(db)
const app = application(db, { demo: true })
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
app.use(express.static(dist))
app.get(/.*/, (req, res) => res.sendFile('index.html', { root: dist }))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 940 } })
page.setDefaultTimeout(5200)
const issues = []
page.on('pageerror', (e) => issues.push(e.message))
page.on('response', (r) => {
  if (r.status() >= 400) issues.push(r.status() + ' ' + r.url())
})
page.on('console', (msg) => {
  if (msg.type() === 'error') issues.push(msg.text())
})
const click = (name) => page.getByRole('button', { name, exact: true }).last().click()
const shot = async (name) => {
  if (process.env.QA_DIR)
    await page.screenshot({
      path: join(process.env.QA_DIR, name + '.png'),
      fullPage: true,
      animations: 'disabled'
    })
}
async function go(path) {
  await page.goto(url + path, { waitUntil: 'load' })
  await page.waitForFunction(() => !!document.querySelector('main, .label-page'))
  await page.waitForTimeout(360)
}
async function assertBrand() {
  const tile = page.locator('.brand-tile').first()
  assert.equal(await tile.evaluate((e) => getComputedStyle(e).backgroundColor), 'rgb(255, 255, 255)')
  assert.ok(await tile.locator('img').evaluate((e) => e.complete && e.naturalWidth > 0))
}
async function fill(name, value) {
  const field = page.getByPlaceholder(name, { exact: true })
  await field.fill(value)
  await field.blur()
}
async function confirm(action, kind, qty) {
  await click('确认' + action)
  const confirmButton = page.getByRole('dialog').getByRole('button', { name: '确认过账', exact: true })
  await confirmButton.waitFor()
  await confirmButton.evaluate(async (button) => {
    const dialog = button.closest('[role="dialog"]')
    await Promise.allSettled(dialog.getAnimations({ subtree: true }).map((a) => a.finished))
  })
  assert.ok(
    await confirmButton.evaluate((button) => {
      const box = button.getBoundingClientRect()
      return box.top >= 0 && box.bottom <= innerHeight
    }),
    action + '过账按钮超出当前窗口'
  )
  await confirmButton.click()
  await page.getByText(action + '已过账', { exact: true }).waitFor()
  const txn = transactions(db)[0]
  assert.equal(txn.kind, kind)
  assert.equal(txn.afterQty, qty)
  return txn
}
async function selectLabel(text) {
  await page.locator('.el-select-dropdown__item:visible').filter({ hasText: text }).first().click()
}
async function scanMobile(path) {
  await go(path)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  if (overflow > 2) issues.push('窄屏页面溢出 ' + path + ' ' + overflow + 'px')
}
try {
  await go('/inventory')
  await page.getByRole('button', { name: '库管员' }).waitFor()
  assert.match(page.url(), /login/)
  await assertBrand()
  await shot('login')
  await click('管理员')
  await page.waitForURL('**/inventory')
  await page.locator('tbody').getByText('TP-0031', { exact: true }).first().waitFor()
  await go('/overview')
  await page.locator('.donut svg').waitFor()
  await page.waitForTimeout(510)
  await shot('overview')
  await assertBrand()
  await page.locator('.theme-btn').click()
  await assertBrand()
  await shot('dark')
  await page.locator('.theme-btn').click()
  await page.locator('.distribution-info button').first().click()
  await page.waitForURL('**/inventory?age=0-2')
  await go('/inventory?stack=TP-0031')
  await page.getByText('批次追溯', { exact: true }).waitFor()
  await shot('drawer')
  await click('平面图定位')
  await page.locator('.slot.selected').waitFor()
  await click('追溯详情')
  await page.getByText('批次追溯', { exact: true }).waitFor()
  await click('打印标签')
  await page.locator('.label .code svg').waitFor()
  await page.emulateMedia({ media: 'print' })
  assert.equal(await page.locator('.tools').first().isVisible(), false)
  const pdf = await page.pdf({ format: 'A4' })
  assert.ok(pdf.length > 5000)
  await page.emulateMedia({ media: 'screen' })
  await shot('label')
  console.log('登录、明暗主题、看板下钻、双向定位、二维码和打印检查通过')
  await page.setViewportSize({ width: 1280, height: 600 })
  await go('/inbound?location=A1-01-04-01&product=BZP-JG-0001')
  await fill('填写前道工序或车间', '冲压')
  await page.locator('.el-form-item').filter({ hasText: '隔层材料' }).locator('.el-select').first().click()
  await selectLabel('蓝色保护布')
  await fill('实际堆高', '105')
  await fill('实际重量', '95')
  await shot('inbound')
  const row = await confirm('生产转入', 'RK', 72)
  const suffix = '?stack=' + row.stack + '&batch=' + row.batch
  await go('/map')
  const targetSlot = page.locator('#slot-A1-01-04-01')
  assert.match(await targetSlot.innerText(), /72 件/)
  await go('/overview')
  await page.locator('.donut svg').waitFor()
  assert.match(await page.locator('.stat').first().innerText(), /1,245/)
  await go('/outbound' + suffix)
  await fill('填写本次领取件数', '17')
  await fill('填写包装线或领用去向', '包装三线')
  await fill('填写领用人姓名', '示例领用人')
  await shot('outbound')
  const picked = await confirm('包装领用', 'CK', 55)
  assert.match(picked.note, /非先进先出/)
  await go('/map')
  assert.match(await targetSlot.innerText(), /4×12 \.?\+ 7 · 55 件/)
  await go('/stocktake' + suffix)
  await fill('输入实际件数', '53')
  await fill('有差异时请说明原因，复核人由系统记录', '实物复点比账面少两件')
  await shot('stocktake')
  await click('提交复核')
  await click('确认提交')
  await page.waitForURL('**/mine?id=*')
  await page.getByRole('button', { name: '撤回申请' }).waitFor()
  assert.equal(stacks(db).find((s) => s.stack === row.stack).qty, 55)
  const supervisor = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 600 } })
  try {
    await supervisor.goto(url + '/workflows?view=pending')
    await supervisor.getByRole('button', { name: '仓库主管', exact: true }).click()
    await supervisor.getByRole('button', { name: '办理', exact: true }).first().click()
    await supervisor.getByRole('button', { name: '通过盘点', exact: true }).click()
    await supervisor.getByRole('button', { name: '确认办理', exact: true }).click()
    await supervisor.getByText('关联单据', { exact: true }).waitFor()
  } finally {
    await supervisor.close()
  }
  assert.equal(transactions(db)[0].kind, 'PD')
  assert.equal(transactions(db)[0].afterQty, 53)
  assert.equal(transactions(db)[0].reviewer, '仓库主管')
  await go('/outbound' + suffix)
  await page.getByText('整垛领用', { exact: true }).click()
  await fill('填写包装线或领用去向', '包装三线')
  await fill('填写领用人姓名', '示例领用人')
  await confirm('包装领用', 'CK', 0)
  assert.ok(!stacks(db).some((s) => s.stack === row.stack))
  await click('查看流水')
  await page.getByText('4 条', { exact: true }).waitFor()
  await shot('transactions')
  console.log('转入 72 → 领用后 55 → 盘点 53 → 整垛清零，四笔流水通过')
  await page.setViewportSize({ width: 1440, height: 940 })
  for (const name of ['users', 'logs', 'reports', 'map', 'inventory', 'products', 'locations', 'warnings']) {
    await go('/' + name)
    await page.locator('.panel,.wh-card').first().waitFor()
    assert.ok((await page.locator('main').innerText()).length > 40)
    await shot(name)
  }
  await go('/inventory?stack=TP-0031')
  await click('管理堆垛')
  await page.getByText('移垛', { exact: true }).click()
  const move = page.getByRole('dialog').filter({ hasText: '移垛 · TP-0031' })
  await move.locator('.el-select').click()
  await selectLabel('A1-01-04-01')
  await move.getByRole('button', { name: '保存' }).click()
  await page.locator('.fields').getByText('A1-01-04-01', { exact: true }).waitFor()
  await click('管理堆垛')
  await page.getByText('补码', { exact: true }).click()
  const code = page.getByRole('dialog').filter({ hasText: '补码 · TP-0031' })
  await code.locator('input').fill('LABEL-0031')
  await code.getByRole('button', { name: '保存' }).click()
  await page.locator('.fields').getByText('LABEL-0031', { exact: true }).waitFor()
  await click('管理堆垛')
  await page.getByText('登记占道', { exact: true }).click()
  const flag = page.getByRole('dialog').filter({ hasText: '登记占道 · TP-0031' })
  await flag.locator('textarea').fill('超出标线，待现场核对')
  await flag.getByRole('button', { name: '保存' }).click()
  await page.locator('.fields').getByText('超出标线，待现场核对').waitFor()
  await click('平面图定位')
  await page.locator('.slot.selected').waitFor()
  assert.match(await targetSlot.innerText(), /占道/)
  assert.match(await page.locator('#slot-A1-01-01-01').innerText(), /空位/)
  await go('/warnings?alert=占道')
  await page.getByText('TP-0031', { exact: false }).first().waitFor()
  console.log('看板合计、拆垛余量、移垛定位、补码和占道预警通过')
  await go('/logs')
  await page.setViewportSize({ width: 390, height: 844 })
  await scanMobile('/overview')
  await shot('mobile')
  for (const path of [
    '/inventory',
    '/map',
    '/products',
    '/locations',
    '/outbound',
    '/inbound',
    '/stocktake',
    '/transactions',
    '/reports',
    '/warnings',
    '/users',
    '/logs'
  ]) {
    await scanMobile(path)
    if (['/inventory', '/map', '/inbound'].includes(path)) await shot('mobile-' + path.slice(1))
  }
  await click('账户菜单')
  await page.getByText('退出登录', { exact: true }).click()
  await page.getByRole('button', { name: '只读用户' }).waitFor()
  await shot('mobile-login')
  await click('只读用户')
  await page.waitForURL('**/overview')
  await go('/inbound')
  assert.match(page.url(), /overview/)
  await go('/users')
  assert.match(page.url(), /overview/)
  console.log('管理页面、窄屏布局、只读权限与退出检查完成')
  assert.deepEqual([...new Set(issues)], [])
} catch (e) {
  console.error(issues)
  await shot('failure')
  console.error((await page.locator('body').innerText()).slice(-650))
  throw e
} finally {
  await browser.close()
  server.close()
  db.close()
}
