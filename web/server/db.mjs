import { installAccess } from './access.mjs'
import { installWorkflow } from './workflow.mjs'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export const databasePath = (demo = false) =>
  join(
    process.env.WMS_DATA_DIR || fileURLToPath(new URL('../.data/', import.meta.url)),
    demo ? 'demo.sqlite' : 'warehouse.sqlite'
  )

export function openDb(file = ':memory:') {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try {
    db.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'))
    installAccess(db)
    installWorkflow(db)
    return db
  } catch (e) {
    db.close()
    throw e
  }
}

export function atomic(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

// 生产日期、库龄和业务单号统一按中国标准时间计算。
export function now(offsetDays = 0) {
  return new Date(Date.now() + 8 * 3600000 + offsetDays * 86400000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ')
}
export const today = (offset = 0) => now(offset).slice(0, 10)
export const random = () => randomBytes(24).toString('base64url')

export function hashPassword(password) {
  const salt = random()
  return salt + ':' + scryptSync(password, salt, 64).toString('hex')
}
export function matchPassword(password, stored) {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(hash, 'hex'))
}
export function requireThat(condition, message, code = 400) {
  if (!condition) throw Object.assign(new Error(message), { statusCode: code })
}
export function str(raw, title, max = 64, optional = false) {
  if (optional && raw == null) return ''
  requireThat(
    typeof raw === 'string' && (optional || raw.trim()) && raw.trim().length <= max,
    title + '需填写且不超过 ' + max + ' 字'
  )
  return raw.trim()
}
export function num(n, title, min = 1, max = 1000000, decimal = false) {
  requireThat(
    (decimal ? Number.isFinite(n) : Number.isSafeInteger(n)) && n >= min && n <= max,
    title + '须为 ' + min + ' 至 ' + max + (decimal ? ' 之间的数值' : ' 之间的整数')
  )
  return n
}
export function oneOf(value, list, title) {
  requireThat(list.includes(value), title + '无效')
  return value
}
export function audit(db, who, action, subject, detail = '', time = now()) {
  db.prepare(
    'INSERT INTO operation_log(userId,operator,createdAt,action,subject,detail,ip) VALUES(?,?,?,?,?,?,?)'
  ).run(who.id, who.displayName, time, action, subject, detail, who.ip || '')
}
export function nextNumber(db, prefix, time = now(), width = 4) {
  const key = prefix + '-' + (time ? time.slice(0, 10).replaceAll('-', '') + '-' : '')
  const { value } = db
    .prepare(
      'INSERT INTO sequence VALUES(?, 1) ON CONFLICT(name) DO UPDATE SET value=value+1 RETURNING value'
    )
    .get(key)
  return key + String(value).padStart(width, '0')
}
