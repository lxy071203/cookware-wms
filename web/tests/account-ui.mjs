import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { chromium } from 'playwright-core'
import { application } from '../server/app.mjs'
import { openDb, random } from '../server/db.mjs'
import { seed } from '../server/seed.mjs'

// 独立的正式模式测试库和临时端口。页面、权限和密码校验都由实际应用处理。
const db = openDb()
const initial = { admin: random(), keeper: random(), reader: random() }
seed(db, initial)
const app = application(db)
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
app.use(express.static(dist))
app.get(/.*/, (_, res) => res.sendFile('index.html', { root: dist }))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
const issues = []
const open = async (width = 1280, height = 600) => {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width, height } })
  page.setDefaultTimeout(10500)
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) issues.push([r.status(), new URL(r.url()).pathname])
  })
  await page.goto(origin + '/login')
  await page.locator('.signin').waitFor()
  return page
}
const button = (p, name) => p.getByRole('button', { name, exact: true })
const shot = async (p, name) => {
  if (process.env.QA_DIR)
    await p.screenshot({ path: join(process.env.QA_DIR, 'account-' + name + '.png'), animations: 'disabled' })
}
async function login(p, username, password) {
  await p.locator('input[name="username"]').fill(username)
  await p.locator('input[name="password"]').fill(password)
  await p.locator('.signin').click()
  await p.waitForURL('**/overview')
  await p.locator('.donut svg').waitFor()
}
async function settings(p) {
  await button(p, '账户菜单').click()
  await p.getByRole('menuitem', { name: '账户设置' }).click()
  const d = p.locator('.mendhaev-account')
  await d.waitFor()
  await d.evaluate(async (e) => {
    await Promise.allSettled(e.getAnimations({ subtree: true }).map((a) => a.finished))
  })
  assert.ok(
    await d.evaluate((e) => {
      const r = e.getBoundingClientRect()
      return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1
    }),
    '账户设置应在可视区域内'
  )
  return d
}
async function changeMode(p, on) {
  const d = await settings(p)
  const toggle = d.getByRole('switch', { name: '全站演示模式' })
  assert.equal(await toggle.isChecked(), !on)
  if (on) {
    await p.locator('.el-message--success').last().waitFor({ state: 'hidden' })
    await shot(p, 'settings')
    await d.locator('.el-switch').click()
    await button(p.locator('.el-message-box'), '取消').click()
    assert.equal(await toggle.isChecked(), false)
  }
  await d.locator('.el-switch').click()
  await button(p.locator('.el-message-box'), on ? '确认开启' : '确认关闭').click()
  await p.waitForURL('**/login')
  await p.locator('.signin').waitFor()
  assert.equal(await p.locator('.examples button').count(), on ? 7 : 0)
}
async function editTarget(p, d, username) {
  await d.locator('.account-target').click()
  await p
    .locator('.el-select-dropdown__item:visible')
    .filter({ hasText: username + ' ·' })
    .click()
  assert.equal(await d.getByPlaceholder('请输入当前密码').count(), 0)
}
try {
  const admin = await open()
  const watcher = await open(1366, 768)
  const worker = await open()
  assert.equal(await watcher.locator('.examples').count(), 0)
  await login(admin, 'admin', initial.admin)
  await login(worker, 'keeper', initial.keeper)
  const employee = await settings(worker)
  assert.equal(await employee.getByRole('switch').count(), 0)
  assert.equal(await employee.locator('.account-target').count(), 0)
  await button(employee, '取消').click()
  const dialog = await settings(admin)
  await editTarget(admin, dialog, 'keeper')
  await shot(admin, 'reset')
  const next = random()
  await dialog.getByPlaceholder('10 至 128 位').fill(next)
  await dialog.getByPlaceholder('再次输入新密码').fill(random())
  await button(dialog, '确认重置').click()
  await dialog.getByText('两次输入的新密码不一致。').waitFor()
  await dialog.getByPlaceholder('再次输入新密码').fill(next)
  await button(dialog, '确认重置').click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(new URL(admin.url()).pathname, '/overview')
  await worker.reload()
  await worker.waitForURL('**/login')
  await login(worker, 'keeper', next)
  const own = await settings(worker)
  const updated = random()
  await own.getByPlaceholder('请输入当前密码').fill(next)
  await own.getByPlaceholder('10 至 128 位').fill(updated)
  await own.getByPlaceholder('再次输入新密码').fill(updated)
  await button(own, '保存并重新登录').click()
  await worker.waitForURL('**/login')
  await login(worker, 'keeper', updated)
  console.log('本人改密、管理员重置、旧会话撤销与新密码登录通过')
  await changeMode(admin, true)
  await watcher.locator('.examples button').first().waitFor()
  assert.equal(await watcher.locator('.examples button').count(), 7)
  for (const p of [admin, watcher]) {
    assert.ok(
      await p.locator('.examples').evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight),
      '七个岗位应全部可见'
    )
    await shot(p, 'login-' + p.viewportSize().width)
  }
  await button(watcher, '管理员').click()
  await watcher.waitForURL('**/overview')
  const practice = await settings(watcher)
  assert.ok(await practice.getByRole('switch').isDisabled())
  assert.equal(await practice.locator('input[type=password]').count(), 0)
  await shot(watcher, 'practice-admin')
  await button(practice, '退出到登录页').click()
  await watcher.waitForURL('**/login')
  await button(watcher, '生产车间').click()
  await watcher.waitForURL('**/apply')
  await login(admin, 'admin', initial.admin)
  await admin.getByText('正式账号', { exact: true }).waitFor()
  await changeMode(admin, false)
  await watcher.waitForURL((url) => url.pathname === '/login')
  await watcher.locator('.signin').waitFor()
  assert.equal(await watcher.locator('.examples').count(), 0)
  await worker.reload()
  await worker.locator('.donut svg').waitFor()
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_txn').get().n, 88)
  assert.equal(db.prepare('SELECT count(*) n FROM workflow').get().n, 0)
  assert.deepEqual(issues, [])
  console.log('双端演示开关即时响应、七岗入口、正式登录与演示退出验证通过')
} finally {
  await browser.close()
  await new Promise((resolve) => server.close(resolve))
  app.locals.closeDemo()
  db.close()
}
