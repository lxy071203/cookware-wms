import express from 'express'
import { allow, assignRole, can, demoRoles, requireAdmin, roleDirectory } from './access.mjs'
import { workflows } from './workflow.mjs'
import { periodCsv } from './period.mjs'
import { random, hashPassword, matchPassword, audit, requireThat, now, atomic } from './db.mjs'
import { products, locations, stacks, transactions, snapshot, csv, exportsByType } from './queries.mjs'
import { post } from './posting.mjs'
import { manage } from './management.mjs'

const uid = (req) =>
  req.headers.cookie
    ?.split(/;\s*/)
    .find((x) => x.startsWith('wms.sid='))
    ?.slice(8) || ''
const eightHours = 8 * 3600 * 1000
const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i

export function application(db, { demo = false, publicOrigin = '' } = {}) {
  const app = express()
  app.disable('x-powered-by')
  // 对外服务只监听本机，网关覆盖 X-Forwarded-For 后按来源地址计算登录限流。
  if (publicOrigin) app.set('trust proxy', 'loopback')
  const router = express.Router()
  const failures = new Map()
  const placeholder = hashPassword(random())
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin'
    })
    if (demo && !local.test(req.get('host') || ''))
      return res.status(403).send('本地演示仅允许在当前电脑访问')
    next()
  })
  router.use(express.json({ limit: '512kb' }))
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.method === 'POST') {
      const expected = publicOrigin || req.protocol + '://' + req.get('host')
      requireThat(req.get('origin') === expected, '请从本系统页面提交', 403)
      requireThat(
        req.is('application/json') && req.body && !Array.isArray(req.body) && typeof req.body === 'object',
        '请求格式有误'
      )
    }
    const session = db
      .prepare(
        `SELECT a.id,a.username,a.displayName,a.role,s.csrf FROM session s
        JOIN account a ON a.id=s.userId WHERE s.id=? AND s.expires>? AND a.active=1`
      )
      .get(uid(req), Date.now())
    req.account = session ? { ...assignRole(db, session), ip: req.ip } : null
    req.csrf = session?.csrf || ''
    next()
  })
  router.get('/session', (req, res) => {
    const { ip, ...account } = req.account || {}
    res.json({ user: req.account ? account : null, csrf: req.csrf, demo })
  })
  router.post('/login', (req, res) => {
    const b = req.body
    const ip = req.ip
    if (failures.size > 256)
      for (const [key, items] of failures) if (items.at(-1) < Date.now() - 60000) failures.delete(key)
    const recent = (failures.get(ip) || []).filter((n) => Date.now() - n < 60000)
    requireThat(recent.length < 12, '登录失败次数过多，请稍后再试', 429)
    const isDemo = demo && demoRoles.includes(b.demoRole)
    const name = isDemo ? b.demoRole : b.username
    requireThat(typeof name === 'string' && name.length <= 32, '请输入账号')
    const account = db.prepare('SELECT * FROM account WHERE username=? AND active=1').get(name)
    const verified = isDemo
      ? account?.role === b.demoRole
      : typeof b.password === 'string' &&
        b.password.length <= 128 &&
        matchPassword(b.password, account?.passwordHash || placeholder)
    if (!account || !verified) {
      failures.set(ip, [...recent, Date.now()])
      requireThat(false, '账号或密码有误，或该账号已停用', 401)
    }
    failures.delete(ip)
    const sid = random(),
      csrf = random()
    const clientUser = assignRole(db, account)
    const time = now()
    atomic(db, () => {
      db.prepare('DELETE FROM session WHERE id=? OR expires<=?').run(uid(req), Date.now())
      db.prepare('INSERT INTO session VALUES(?,?,?,?)').run(sid, account.id, csrf, Date.now() + eightHours)
      db.prepare('UPDATE account SET lastLoginAt=? WHERE id=?').run(time, account.id)
      audit(db, { ...clientUser, ip }, '登录', account.username, isDemo ? '本机演示' : '账号登录', time)
    })
    res.cookie('wms.sid', sid, {
      httpOnly: true,
      secure: publicOrigin.startsWith('https://'),
      sameSite: 'strict',
      maxAge: eightHours,
      path: '/'
    })
    res.json({ user: clientUser, csrf, demo })
  })
  router.use((req, res, next) => {
    requireThat(req.account, '登录已失效，请重新登录', 401)
    if (req.method === 'GET' && req.get('x-csrf-token') && req.get('x-csrf-token') !== req.csrf)
      requireThat(false, '登录账号已变化，请刷新页面', 401)
    if (req.method === 'POST')
      requireThat(req.csrf && req.get('x-csrf-token') === req.csrf, '会话已更新，请刷新后重试', 403)
    next()
  })
  router.post('/logout', (req, res) => {
    db.prepare('DELETE FROM session WHERE id=?').run(uid(req))
    res.clearCookie('wms.sid', { path: '/' })
    audit(db, req.account, '退出', req.account.username)
    res.json({ ok: true })
  })
  for (const [name, handler] of Object.entries({
    stacks,
    transactions,
    locations,
    products,
    overview: snapshot
  })) {
    router.get('/' + name, (req, res) => {
      allow(req.account, name === 'transactions' ? 'ledger' : 'stockRead')
      res.json(handler(db))
    })
  }
  router.get('/request-products', (req, res) => {
    requireThat(can(req.account, 'applyInbound') || can(req.account, 'applyOutbound'), '无申请权限', 403)
    const catalog = products(db)
    const available = new Map()
    if (can(req.account, 'applyOutbound')) {
      for (const r of stacks(db, catalog))
        if (r.status === '待包装') available.set(r.product, (available.get(r.product) || 0) + r.qty)
    }
    res.json(
      catalog
        .filter((p) => p.active || available.has(p.code))
        .map(({ code, name, form, spec, color, active, unit }) => ({
          code,
          name,
          form,
          spec,
          color,
          active,
          unit,
          available: can(req.account, 'applyOutbound') ? available.get(code) || 0 : undefined
        }))
    )
  })
  router.get('/metrics', (req, res) => {
    allow(req.account, 'stockRead')
    res.json(
      transactions(db).map(({ kind, change, createdAt, product, reversed }) => ({
        kind,
        change,
        createdAt,
        product,
        reversed
      }))
    )
  })
  router.get('/workflows', (req, res) => res.json(workflows(db, req.account)))
  router.get('/roles', (req, res) => {
    requireAdmin(req.account)
    res.json(roleDirectory(db))
  })
  router.get('/users', (req, res) => {
    requireAdmin(req.account)
    res.json(
      db
        .prepare('SELECT id,username,displayName,role,active,createdAt,lastLoginAt FROM account ORDER BY id')
        .all()
        .map((u) => ({ ...u, active: !!u.active }))
    )
  })
  router.get('/logs', (req, res) => {
    requireAdmin(req.account)
    res.json(db.prepare('SELECT * FROM operation_log ORDER BY id DESC LIMIT 1000').all())
  })
  for (const path of [
    'inbounds',
    'outbounds',
    'stocktakes',
    'reversals',
    'mix',
    'appends',
    'applications',
    'decisions',
    'inspections',
    'readings'
  ]) {
    router.post('/' + path, (req, res) =>
      res.json(post(db, req.account, path, req.body, req.get('idempotency-key')))
    )
  }
  for (const action of ['products', 'locations', 'stacks', 'users', 'roles', 'password']) {
    router.post('/' + action, (req, res) => res.json(manage(db, req.account, action, req.body)))
  }
  router.use('/exports', (req, res, next) => {
    allow(req.account, 'export')
    next()
  })
  router.get('/exports/period.csv', (req, res) => {
    const data = periodCsv(db, req.query.from, req.query.to)
    res.attachment('period.csv').type('text/csv').send(data)
  })
  router.get('/exports/warehouse', (req, res) => {
    allow(req.account, 'ledger')
    const data = snapshot(db)
    const tx = transactions(db).map(({ operator, recipient, reviewer, note, ...t }) => t)
    res.attachment('warehouse.json').json({
      ...data,
      locations: data.locations.map(({ note, ...l }) => l),
      stacks: data.stacks.map(({ note, obstructionNote, ...r }) => r),
      transactions: tx
    })
  })
  for (const [kind, [handler, columns]] of Object.entries(exportsByType)) {
    router.get('/exports/' + kind + '.csv', (req, res) => {
      if (kind === 'transactions') allow(req.account, 'ledger')
      res
        .attachment(kind + '.csv')
        .type('text/csv')
        .send(csv(handler(db), columns))
    })
  }
  router.use((req, res) => res.status(404).json({ message: '未找到请求的接口' }))
  router.use((error, req, res, next) => {
    const code = error.statusCode || 500
    if (code === 413) return res.status(413).json({ message: '数据量过大，请按区域分批盘点。' })
    if (code >= 500) console.error('业务异常', error.code || error.name)
    const message =
      error.type === 'entity.parse.failed'
        ? '请求内容有误'
        : code >= 500
          ? '服务暂不可用，本次操作未完成'
          : error.message
    res.status(code).json({ message })
  })
  app.use('/api', router)
  return app
}
