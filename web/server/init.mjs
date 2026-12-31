import { readFileSync } from 'node:fs'
import { openDb, databasePath, atomic, random, hashPassword } from './db.mjs'
import { seed, demoPeople } from './seed.mjs'

const demo = process.argv.includes('--demo')
const db = openDb(databasePath(demo))
if (demo) {
  seed(db)
  demoPeople(db)
  console.log('演示库已就绪。')
} else if (process.argv.includes('--sample') && !db.prepare('SELECT 1 FROM account').get()) {
  const fromPipe = process.argv.includes('--passwords-stdin')
  const names = ['admin', 'keeper', 'reader']
  const additional = ['production', 'packing', 'quality', 'supervisor']
  let credentials
  if (fromPipe) {
    try {
      credentials = JSON.parse(readFileSync(0, 'utf8'))
    } catch {
      throw new Error('初始账号输入格式错误')
    }
  } else credentials = Object.fromEntries(names.map((name) => [name, random().slice(0, 22)]))
  if (!credentials || Array.isArray(credentials) || typeof credentials !== 'object')
    throw new Error('初始账号须使用 JSON 对象')
  names.push(...additional.filter((name) => Object.hasOwn(credentials, name)))
  if (Object.keys(credentials).some((name) => !names.includes(name))) throw new Error('存在未知的初始账号')
  const values = names.map((name) => credentials[name])
  if (
    values.some((p) => typeof p !== 'string' || p.length < 16 || p.length > 128) ||
    new Set(values).size !== names.length
  )
    throw new Error('示例库须提供基础账号，每个启用的账号均需独立强口令')
  seed(db, credentials)
  // 仅在有意初始化无快速登录的示例库时，通过标准输出交付一次性初始凭据。
  if (fromPipe) console.log('示例库已创建，已禁用快捷登录。')
  else process.stdout.write(JSON.stringify(credentials))
} else if (process.argv.includes('--passwords-stdin')) {
  throw new Error('带初始口令的示例库仅能在空库创建一次')
} else if (!db.prepare('SELECT 1 FROM account').get()) {
  const password = random()
  atomic(db, () =>
    db
      .prepare('INSERT INTO account(username,displayName,role,passwordHash) VALUES(?,?,?,?)')
      .run('admin', '系统管理员', 'admin', hashPassword(password))
  )
  console.log('空库已创建。管理员账号 admin，随机生成的初始密码仅显示这一次，请妥善保存并及时修改。')
  console.log(password)
} else console.log('已存在账号，未修改原有数据。')
db.close()
