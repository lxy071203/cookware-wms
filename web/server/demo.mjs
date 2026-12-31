import { demoRoles, requireAdmin } from './access.mjs'
import { atomic, audit, openDb, requireThat } from './db.mjs'
import { seed, demoPeople } from './seed.mjs'

// 课堂上所有设备共用练习库。每次开启都从内置样例开始，不复制真实库存、用户或日志。
function practiceRoom(wrap) {
  const db = openDb()
  try {
    seed(db)
    demoPeople(db)
    return wrap(db, true, true)
  } catch (error) {
    db.close()
    throw error
  }
}

export function demoMode(db, localDemo, wrap) {
  const primary = wrap(db, localDemo, false)
  const enabled = db.prepare('SELECT enabled FROM demo_setting WHERE id=1').get().enabled
  let practice = localDemo ? primary : enabled ? practiceRoom(wrap) : null
  return {
    get enabled() {
      return !!practice
    },
    forSession(sid) {
      return sid.startsWith('d.') ? practice : primary
    },
    forLogin(body) {
      if (!Object.hasOwn(body, 'demoRole')) return primary
      requireThat(practice, '演示模式已关闭，请使用账号密码登录', 403)
      requireThat(demoRoles.includes(body.demoRole), '请选择有效的演示岗位')
      return practice
    },
    switchMode(who, sid, next) {
      requireAdmin(who)
      requireThat(!localDemo && !sid.startsWith('d.'), '请使用正式管理员账号切换演示模式', 403)
      requireThat(typeof next === 'boolean', '请选择演示模式状态')
      requireThat(next !== !!practice, '演示状态已改变，请刷新后重试', 409)
      const nextRoom = next ? practiceRoom(wrap) : null
      try {
        atomic(db, () => {
          db.prepare('UPDATE demo_setting SET enabled=? WHERE id=1').run(Number(next))
          db.prepare('DELETE FROM session WHERE id=?').run(sid)
          audit(db, who, next ? '开启演示模式' : '关闭演示模式', '全站演示')
        })
      } catch (error) {
        nextRoom?.db.close()
        throw error
      }
      // 关闭整个练习库后，旧的免密会话在下次开启时也无法使用。
      practice?.db.close()
      practice = nextRoom
    },
    close() {
      if (!localDemo) practice?.db.close()
      practice = null
    }
  }
}

// 保护共享课堂的七个入口，访客仍可用自定义账号和角色练习管理。
export function protectDemoRoles(db, action, body) {
  if (action === 'roles') {
    requireThat(!demoRoles.includes(String(body.code).trim()), '演示岗位权限受保护，请使用自定义角色', 403)
  }
  if (action === 'users' && Number.isSafeInteger(body.id)) {
    const target = db.prepare('SELECT username,role FROM account WHERE id=?').get(body.id)
    if (target && demoRoles.includes(target.username)) {
      requireThat(body.active === true && body.role === target.role, '不能停用或更换预设演示岗位', 403)
    }
  }
}
