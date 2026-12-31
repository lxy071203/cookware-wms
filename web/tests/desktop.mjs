import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import express from 'express'
import { chromium } from 'playwright-core'
import { application } from '../server/app.mjs'
import { openDb, random } from '../server/db.mjs'
import { seed } from '../server/seed.mjs'

const db = openDb()
const password = random()
seed(db, { admin: password })
const app = application(db)
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
app.use(express.static(dist))
app.get(/.*/, (req, res) => res.sendFile('index.html', { root: dist }))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 768 } })
const issues = []
page.on('pageerror', (e) => issues.push(e.message))
page.on('response', (r) => {
  if (r.status() >= 400) issues.push(r.status() + ' ' + r.url())
})
page.on('console', (m) => {
  if (m.type() === 'error') issues.push(m.text())
})
page.setDefaultTimeout(8000)
const shot = async (name, prefix = 'pc') => {
  if (process.env.QA_DIR)
    await page.screenshot({
      path: join(process.env.QA_DIR, prefix + '-' + page.viewportSize().width + '-' + name + '.png'),
      animations: 'disabled'
    })
}
try {
  await page.goto(url + '/login')
  await page.locator('input[type="password"]').waitFor()
  assert.equal(await page.getByText('库管员', { exact: true }).count(), 0)
  await shot('login')
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.locator('.signin').waitFor()
  assert.ok(await page.locator('.signin').evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight))
  await shot('login', 'window')
  await page.locator('input').first().fill('admin')
  await page.locator('input[type="password"]').fill(password)
  await page.locator('button.el-button--primary').click()
  await page.waitForURL('**/overview')
  for (const [width, height] of [
    [1366, 768],
    [1440, 900],
    [1920, 1080],
    [1280, 720],
    // 扣除浏览器工具栏和任务栏，覆盖常见笔记本窗口及系统显示缩放。
    [1366, 625],
    [1280, 600],
    [1152, 648],
    [1536, 735]
  ]) {
    await page.setViewportSize({ width, height })
    for (const [name, query, ready] of [
      ['overview', '', '.donut svg'],
      ['map', '', '.slot'],
      ['inventory', '', '.el-table__row'],
      ['inbound', '?product=BZP-JG-0001&location=A1-01-04-01', '.product-info'],
      ['outbound', '?stack=TP-0031', '.el-table__row'],
      ['stocktake', '?stack=TP-0031', '.wh-review']
    ]) {
      await page.goto(url + '/' + name + query)
      await page.locator(ready).first().waitFor()
      await page.waitForTimeout(name === 'overview' ? 600 : 140)
      const result = await page.evaluate(() => {
        const $ = (s) => document.querySelector(s)
        const overflow = (s) =>
          Math.max(0, ...Array.from(document.querySelectorAll(s), (e) => e.scrollWidth - e.clientWidth))
        const bottom = (s) => Math.round($(s)?.getBoundingClientRect().bottom || 0)
        const menu = $('.menu-left')
        return {
          height: document.documentElement.scrollHeight,
          desktop: !!menu && !!menu.clientHeight && !!$('.art-mixed-menu')?.clientHeight,
          menuOverflow: menu ? menu.scrollHeight - menu.clientHeight : 0,
          horizontal: document.documentElement.scrollWidth - innerWidth,
          plan: overflow('.plan-scroll'),
          clipped: overflow('.slot>span,.slot>b'),
          table: overflow('.el-table__body-wrapper .el-scrollbar__wrap'),
          pager: bottom('.inventory-table .pages'),
          action: bottom('.wh-buttons'),
          noteCovered:
            !!$('.wh-notes') && bottom('.wh-notes') > $('.wh-buttons').getBoundingClientRect().top + 1,
          slotCount: document.querySelectorAll('.slot').length,
          updatedAt: bottom('.timestamp'),
          cards: bottom('.columns'),
          lastSlot: bottom('.blocks'),
          actionsVisible: $('.wh-buttons') ? getComputedStyle($('.wh-review')).position === 'sticky' : true
        }
      })
      console.log(width + 'x' + height, name, JSON.stringify(result))
      if (
        !result.desktop ||
        result.menuOverflow > 2 ||
        (name === 'map' && result.slotCount !== 32) ||
        (name === 'inventory' && (!result.pager || result.pager > height)) ||
        result.noteCovered ||
        result.horizontal > 2 ||
        result.plan > 2 ||
        result.table > 2 ||
        !result.actionsVisible ||
        result.clipped > 2 ||
        result.action > height ||
        result.updatedAt > height ||
        result.cards > height ||
        result.lastSlot > height
      )
        issues.push([width, height, name, result])
      await shot(name, height <= 700 || width === 1536 ? 'window' : 'pc')
    }
  }
  assert.deepEqual(issues, [])
  console.log('正式账号登录和八组桌面视口检查通过')
} finally {
  await browser.close()
  server.close()
  db.close()
}
