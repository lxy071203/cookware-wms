import { atomic, audit, str, num, requireThat, hashPassword, matchPassword } from './db.mjs'
import { allow, requireAdmin, saveRole } from './access.mjs'
import { locations } from './queries.mjs'

function enabled(value) {
  requireThat(typeof value === 'boolean', '请选择启用状态')
  return Number(value)
}
function changeProduct(db, who, b) {
  const code = str(b.code, '半成品编码', 32).toUpperCase()
  requireThat(/^BZP-[A-Z0-9]+-\d{4,}$/.test(code), '请按 BZP-JG-0001 格式填写半成品编码')
  const values = [
    str(b.name, '名称'),
    str(b.category, '类别'),
    str(b.form, '形态'),
    str(b.series, '系列'),
    str(b.spec, '规格'),
    str(b.material, '材质'),
    str(b.color, '产品颜色或涂层'),
    str(b.unit, '单位', 8),
    num(b.stdLayers, '标准层数', 1, 1000),
    num(b.piecesPerLayer, '标准件数'),
    num(b.safetyStock, '安全库存', 0),
    enabled(b.active)
  ]
  if (b.id) {
    const result = db
      .prepare(
        `UPDATE product SET name=?,category=?,form=?,series=?,spec=?,material=?,color=?,unit=?,stdLayers=?,piecesPerLayer=?,safetyStock=?,active=?
      WHERE id=? AND code=?`
      )
      .run(...values, num(b.id, '半成品 ID'), code)
    requireThat(result.changes === 1, '找不到原记录，不能更改半成品编码', 409)
  } else {
    requireThat(!db.prepare('SELECT 1 FROM product WHERE code=?').get(code), '半成品编码已存在', 409)
    db.prepare(
      'INSERT INTO product(code,name,category,form,series,spec,material,color,unit,stdLayers,piecesPerLayer,safetyStock,active) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)'
    ).run(code, ...values)
  }
  audit(db, who, b.id ? '修改半成品' : '新增半成品', code, values[0] + ' · ' + (b.active ? '启用' : '停用'))
}
function changeLocation(db, who, b) {
  const code = str(b.code, '托盘位编码', 30).toUpperCase()
  requireThat(/^[A-Z][A-Z0-9]{0,5}-\d{2}-\d{2}-\d{2}$/.test(code), '请按 A1-01-01-01 格式填写位置')
  const values = [
    num(b.maxLayers, '限层', 1, 1000),
    num(b.maxHeight, '限高', 1, 10000, true),
    num(b.capacity, '容量'),
    num(b.maxWeight, '承重', 1, 100000, true),
    enabled(b.active),
    str(b.note, '托盘位备注', 150, true)
  ]
  const existing = locations(db).find((l) => l.code === code)
  if (b.edit === true) {
    requireThat(existing, '位置不存在', 404)
    requireThat(!existing.stack || b.active, '占用中的位置不可停用，请先移垛', 409)
    db.prepare(
      'UPDATE location SET maxLayers=?, maxHeight=?, capacity=?,maxWeight=?,active=?,note=? WHERE code=?'
    ).run(...values, code)
  } else {
    requireThat(!existing, '托盘位编码已存在', 409)
    db.prepare(
      'INSERT INTO location(code,area,maxLayers,maxHeight,capacity,maxWeight,active,note) VALUES(?,?,?,?,?,?,?,?)'
    ).run(code, code.split('-')[0], ...values)
  }
  audit(
    db,
    who,
    b.edit ? '修改托盘位' : '新增托盘位',
    code,
    values[0] +
      ' 层 · ' +
      values[1] +
      ' cm · ' +
      values[2] +
      ' 件 · ' +
      values[3] +
      ' kg · ' +
      (b.active ? '启用' : '停用')
  )
}
function changeStack(db, who, b) {
  const row = db.prepare('SELECT * FROM stack WHERE stack=? AND present=1').get(str(b.stack, '堆垛号'))
  requireThat(row && row.version === b.version, '堆垛已变化，请刷新并核对', 409)
  let message
  if (b.action === '移垛') {
    const destination = str(b.location, '目标位置')
    const pos = locations(db).find((l) => l.code === destination)
    requireThat(pos?.active && !pos.stack, '需要选择可用空位', 409)
    const { layers, qty } = db
      .prepare('SELECT sum(layers) layers,sum(qty) qty FROM stack_item WHERE stack=?')
      .get(row.stack)
    requireThat(
      pos.maxLayers >= layers &&
        pos.capacity >= qty &&
        pos.maxHeight >= row.height &&
        pos.maxWeight >= row.weight,
      '目标位置的容量或安全限制不足'
    )
    db.prepare("UPDATE stack SET location=?,obstructionNote='', version=version+1 WHERE stack=?").run(
      destination,
      row.stack
    )
    message = row.location + ' → ' + destination + (row.obstructionNote ? ' · 原位置占道标记已解除' : '')
  } else if (b.action === '登记占道' || b.action === '解除占道') {
    const blocked = b.action === '登记占道'
    requireThat(blocked === !row.obstructionNote, '现场标记已改变，请刷新重试', 409)
    const reason = str(b.reason, blocked ? '占道情况' : '复核说明', 200)
    db.prepare('UPDATE stack SET obstructionNote=?,version=version+1 WHERE stack=?').run(
      blocked ? reason : '',
      row.stack
    )
    message = row.location + ' · ' + reason
  } else if (b.action === '调整状态') {
    requireThat(false, '请通过质量检验登记状态变更', 403)
  } else {
    requireThat(b.action === '补码', '操作无效')
    const label = str(b.label, '标签号', 80)
    requireThat(
      !db.prepare('SELECT 1 FROM stack WHERE label=? AND stack<>?').get(label, row.stack),
      '标签号已被使用',
      409
    )
    db.prepare('UPDATE stack SET label=?, version=version+1 WHERE stack=?').run(label, row.stack)
    message = (row.label || '未登记') + ' → ' + label
  }
  audit(db, who, b.action, row.stack, message)
}
function newPassword(raw) {
  requireThat(
    typeof raw === 'string' && raw.length >= 10 && raw.length <= 128,
    '密码长度需在 10 至 128 位之间'
  )
  return hashPassword(raw)
}
function resetPassword(db, who, b) {
  requireAdmin(who)
  const id = num(b.id, '账号 ID')
  requireThat(id !== who.id, '请用当前密码修改本人的密码')
  const target = db.prepare('SELECT username FROM account WHERE id=?').get(id)
  requireThat(target, '账号不存在', 404)
  // 此路径不接收姓名、角色或启用状态，避免用旧表单覆盖其他修改。
  db.prepare('UPDATE account SET passwordHash=? WHERE id=?').run(newPassword(b.password), id)
  db.prepare('DELETE FROM session WHERE userId=?').run(id)
  audit(db, who, '重置密码', target.username)
}
function changeUser(db, who, b) {
  const role = str(b.role, '角色编码', 32)
  requireThat(db.prepare('SELECT 1 FROM access_role WHERE code=?').get(role), '角色不存在')
  const name = str(b.displayName, '姓名', 32)
  const active = enabled(b.active)
  if (b.id) {
    const id = num(b.id, '账号 ID')
    requireThat(id !== who.id || (active && role === 'admin'), '不能停用自己或取消自己的管理员权限')
    const current = db.prepare('SELECT * FROM account WHERE id=?').get(id)
    requireThat(current, '账号不存在', 404)
    requireThat(!b.password || id !== who.id, '请在个人菜单修改自己的密码')
    db.prepare('UPDATE account SET displayName=?,role=?,active=?,passwordHash=? WHERE id=?').run(
      name,
      role,
      active,
      b.password ? newPassword(b.password) : current.passwordHash,
      id
    )
    if (!active || current.role !== role || b.password)
      db.prepare('DELETE FROM session WHERE userId=?').run(id)
    audit(
      db,
      who,
      '修改用户',
      current.username,
      name + ' · ' + role + (active ? ' · 启用' : ' · 停用') + (b.password ? ' · 已重置密码' : '')
    )
  } else {
    const username = str(b.username, '用户名', 32)
    requireThat(/^[a-zA-Z0-9_.-]{3,32}$/.test(username), '用户名需为 3 至 32 位字母、数字、点、横线或下划线')
    requireThat(!db.prepare('SELECT 1 FROM account WHERE username=?').get(username), '用户名已存在', 409)
    db.prepare('INSERT INTO account(username,displayName,passwordHash,role,active) VALUES(?,?,?,?,?)').run(
      username,
      name,
      newPassword(b.password),
      role,
      active
    )
    audit(db, who, '新增用户', username, name + ' · ' + role)
  }
}
export function manage(db, who, action, b) {
  return atomic(db, () => {
    if (action === 'reset-password') {
      resetPassword(db, who, b)
    } else if (action === 'password') {
      const current = db.prepare('SELECT * FROM account WHERE id=?').get(who.id)
      requireThat(
        typeof b.oldPassword === 'string' &&
          b.oldPassword.length <= 128 &&
          matchPassword(b.oldPassword, current.passwordHash),
        '当前密码不正确'
      )
      db.prepare('UPDATE account SET passwordHash=? WHERE id=?').run(newPassword(b.password), who.id)
      db.prepare('DELETE FROM session WHERE userId=?').run(who.id)
      audit(db, who, '修改密码', current.username)
    } else {
      if (action === 'users' || action === 'roles') requireAdmin(who)
      else allow(who, action === 'stacks' ? 'stacks' : 'catalog')
      const handler = {
        roles: saveRole,
        products: changeProduct,
        locations: changeLocation,
        users: changeUser,
        stacks: changeStack
      }[action]
      handler(db, who, b)
    }
    return { ok: true }
  })
}
