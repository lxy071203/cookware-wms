import { audit, num, requireThat, str } from './db.mjs'

// 权限的唯一来源。账号管理、角色配置、审计日志和最终红冲仅限系统管理员。
export const grants = [
  ['stockRead', '库存查询', '看板、分析、堆垛、地图、预警和基础资料'],
  ['ledger', '库存流水', '查看单据、追溯操作人和去向', 'stockRead'],
  ['reports', '库存报表', '查询汇总、堆垛明细和收发存', 'stockRead'],
  ['export', '数据导出', '下载报表，含流水的导出还需流水权限', 'reports'],
  ['catalog', '基础资料维护', '维护半成品和托盘位', 'stockRead'],
  ['stacks', '堆垛管理', '移垛、补码、登记和解除占道', 'stockRead'],
  ['inbound', '转入收货', '办理生产转入、同批追加、混垛和收货确认', 'stockRead'],
  ['outbound', '包装发料', '办理包装领用和领用确认', 'stockRead'],
  ['stocktake', '库存盘点', '发起单垛、分区或全库盘点', 'stockRead'],
  ['reverse', '申请红冲', '申请冲销转入或领用单，由另一管理员复核', 'ledger'],
  ['applyInbound', '转入申请', '由前道工序提出收货请求'],
  ['applyOutbound', '领用申请', '查询可领数量，向仓库申请领用'],
  ['quality', '质量检验', '整垛检验、暂扣和申请解除暂停', 'stockRead'],
  ['review', '主管复核', '审核盘点、异常放行申请', 'stockRead'],
  ['workflowRead', '协同记录', '查阅全体人员的申请与处理记录', 'stockRead']
].map(([code, name, description, requires]) => ({ code, name, description, requires }))
const stock = ['stockRead', 'ledger', 'reports', 'export']
const warehouse = [...stock, 'catalog', 'stacks', 'inbound', 'outbound', 'stocktake', 'reverse']
const builtins = {
  admin: ['系统管理员', grants.map((g) => g.code)],
  keeper: ['库管员', warehouse],
  reader: ['只读用户', stock],
  supervisor: ['仓库主管', [...warehouse, 'review', 'workflowRead']],
  production: ['生产车间', ['applyInbound']],
  packing: ['包装车间', ['applyOutbound']],
  quality: ['质检员', ['quality', 'stockRead', 'ledger']]
}
export const demoRoles = Object.keys(builtins)
export function can(who, permission) {
  if (!who) return false
  if (who.role === 'admin') return true
  return (who.permissions || (Object.hasOwn(builtins, who.role) && builtins[who.role][1]) || []).includes(
    permission
  )
}
export function allow(who, permission) {
  requireThat(can(who, permission), '当前账号无权执行此操作', 403)
}
export function requireAdmin(who) {
  requireThat(who?.role === 'admin', '该操作仅限系统管理员', 403)
}
export function assignRole(db, account) {
  const role = db.prepare('SELECT name,permissions FROM access_role WHERE code=?').get(account.role)
  requireThat(role, '账号角色已失效，请联系管理员', 403)
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    roleName: role.name,
    permissions: JSON.parse(role.permissions)
  }
}
export function roleDirectory(db) {
  return {
    grants,
    roles: db
      .prepare(
        `SELECT r.*,count(a.id) members FROM access_role r LEFT JOIN account a ON a.role=r.code GROUP BY r.code ORDER BY r.rowid`
      )
      .all()
      .map((r) => ({
        ...r,
        permissions: JSON.parse(r.permissions),
        builtin: Object.hasOwn(builtins, r.code),
        locked: ['admin', 'reader'].includes(r.code),
        defaults: builtins[r.code]?.[1]
      }))
  }
}
export function saveRole(db, who, b) {
  requireAdmin(who)
  const code = str(b.code, '角色编码', 32)
  requireThat(
    /^[a-z][a-z0-9_-]{1,31}$/.test(code) && !(code in Object.prototype),
    '角色编码以小写字母开头，使用 2 至 32 位小写字母、数字、横线或下划线'
  )
  requireThat(!['admin', 'reader'].includes(code), '管理员和只读角色受保护')
  const existing = db.prepare('SELECT * FROM access_role WHERE code=?').get(code)
  if (b.create === true) requireThat(!existing, '角色编码已存在', 409)
  else requireThat(existing && existing.version === num(b.version, '版本'), '角色已更新，请刷新后再试', 409)
  const name = str(b.name, '角色名', 20)
  requireThat(!Object.hasOwn(builtins, code) || name === builtins[code][0], '预设角色名称不可更改')
  requireThat(
    !db.prepare('SELECT 1 FROM access_role WHERE name=? AND code<>?').get(name, code),
    '角色名称已存在',
    409
  )
  requireThat(Array.isArray(b.permissions) && b.permissions.length > 0, '请至少选择一项权限')
  const chosen = grants.filter((g) => b.permissions.includes(g.code))
  requireThat(chosen.length === b.permissions.length, '权限无效或重复')
  for (const g of chosen)
    if (g.requires)
      requireThat(
        b.permissions.includes(g.requires),
        g.name + '需要同时授予' + grants.find((x) => x.code === g.requires).name + '权限'
      )
  const rights = JSON.stringify(chosen.map((g) => g.code))
  if (existing) {
    db.prepare('UPDATE access_role SET name=?,permissions=?,version=version+1 WHERE code=?').run(
      name,
      rights,
      code
    )
    db.prepare('DELETE FROM session WHERE userId IN (SELECT id FROM account WHERE role=?)').run(code)
  } else db.prepare('INSERT INTO access_role(code,name,permissions) VALUES(?,?,?)').run(code, name, rights)
  audit(
    db,
    who,
    existing ? '更新角色' : '新增角色',
    code,
    name + ' · ' + chosen.map((x) => x.name).join('、')
  )
}

export function installAccess(db) {
  // v1 的 account.role 有三选一 CHECK。按原 id 迁移账号，原口令、会话、单据与日志外键保留。
  const has = (table, col) => !!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').get(table, col)
  const replacing = !has('account', 'createdAt')
  if (replacing) db.exec('PRAGMA foreign_keys=OFF')
  try {
    db.exec('BEGIN IMMEDIATE')
    const add = db.prepare(
      'INSERT INTO access_role(code,name,permissions) VALUES(?,?,?) ON CONFLICT(code) DO NOTHING'
    )
    for (const [key, [name, rights]] of Object.entries(builtins)) add.run(key, name, JSON.stringify(rights))
    if (replacing)
      db.exec(`
      CREATE TABLE account_v2 (
       id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
       displayName TEXT NOT NULL,passwordHash TEXT NOT NULL,role TEXT NOT NULL REFERENCES access_role(code),
       active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),
       createdAt TEXT NOT NULL DEFAULT (datetime('now','+8 hours')), lastLoginAt TEXT NOT NULL DEFAULT ''
      ) STRICT;
      INSERT INTO account_v2(id,username,displayName,passwordHash,role,active,createdAt,lastLoginAt)
      SELECT id,username,displayName,passwordHash,role,active,
       COALESCE((SELECT min(createdAt) FROM operation_log l WHERE l.action='新增用户' AND l.subject=a.username),''),
       COALESCE((SELECT max(createdAt) FROM operation_log l WHERE l.action='登录' AND l.userId=a.id),'')
      FROM account a;
      DROP TABLE account;
      ALTER TABLE account_v2 RENAME TO account;
    `)
    if (!has('operation_log', 'ip'))
      db.exec("ALTER TABLE operation_log ADD COLUMN ip TEXT NOT NULL DEFAULT ''")
    if (!has('location', 'note')) db.exec("ALTER TABLE location ADD COLUMN note TEXT NOT NULL DEFAULT ''")
    if (!has('stack', 'obstructionNote'))
      db.exec("ALTER TABLE stack ADD COLUMN obstructionNote TEXT NOT NULL DEFAULT ''")
    requireThat(!db.prepare('PRAGMA foreign_key_check').get(), '数据关联校验失败，已停止升级')
    db.exec('COMMIT')
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw e
  } finally {
    if (replacing) db.exec('PRAGMA foreign_keys=ON')
  }
}
