import { atomic, today, now, hashPassword, random, audit } from './db.mjs'
import { inbound, addBatch, changeStock } from './posting.mjs'

const additionalPeople = [
  ['supervisor', '仓库主管', 'supervisor'],
  ['production', '生产车间', 'production'],
  ['packing', '包装车间', 'packing'],
  ['quality', '质检员', 'quality']
]
function addPeople(db, people, passwords) {
  const add = db.prepare('INSERT INTO account(username,displayName,role,passwordHash) VALUES(?,?,?,?)')
  for (const [name, label, role] of people)
    add.run(name, label, role, hashPassword(passwords[name] || random()))
}
// 既有的本机演示库只补齐缺少的岗位，保留既有人员、口令和库存。
export function demoPeople(db) {
  const missing = additionalPeople.filter(
    ([name]) => !db.prepare('SELECT 1 FROM account WHERE username=?').get(name)
  )
  if (missing.length) atomic(db, () => addPeople(db, missing, {}))
}
// 只向空库装载独立生成的示例数据。受保护的展示站可传入每个账号独立的随机口令。
export function seed(db, passwords = {}) {
  if (db.prepare('SELECT count(*) n FROM account').get().n) return
  atomic(db, () => {
    const people = [
      ['admin', '系统管理员', 'admin'],
      ['keeper', '林晓', 'keeper'],
      ['reader', '只读访客', 'reader'],
      ...additionalPeople.filter(([name]) => !!passwords[name])
    ]
    addPeople(db, people, passwords)
    const who = db.prepare('SELECT id,displayName,role FROM account WHERE role=?').get('keeper')
    const catalog = [
      ['JG', '平底煎锅', '锅体', '28 cm', '铝合金', '曜石黑', '6', 12, 80],
      ['CG', '不粘炒锅', '锅体', '32 cm', '铝合金', '深灰', '5', 9, 60],
      ['TG', '双耳汤锅', '锅身', '24 cm', '不锈钢', '银色', '4', 12, 40],
      ['NG', '雪平奶锅', '锅身', '18 cm', '铝合金', '米白', '6', 16, 60],
      ['ZG', '双层蒸锅', '锅身', '28 cm', '不锈钢', '银色', '4', 9, 90],
      ['GG', '钢化玻璃盖', '锅盖', '28 cm', '钢化玻璃', '透明', '5', 12, 100],
      ['JG', '条纹煎盘', '锅体', '26 cm', '铸铁', '炭黑', '5', 10, 70],
      ['CG', '精铁炒锅', '锅体', '34 cm', '精铁', '原铁色', '4', 8, 105],
      ['GG', '不锈钢盖', '锅盖', '24 cm', '不锈钢', '银色', '6', 12, 36]
    ].map(([key, name, form, spec, material, color, layers, pieces, safety], i) => {
      const code = 'BZP-' + key + '-' + String(i + 1).padStart(4, '0')
      const category = { JG: '煎锅', CG: '炒锅', TG: '汤锅', NG: '奶锅', ZG: '蒸锅', GG: '锅盖' }[key]
      db.prepare(
        `INSERT INTO product(code,name,category,form,series,spec,material,color,unit,stdLayers,piecesPerLayer,safetyStock)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        code,
        name,
        category,
        form,
        i % 2 ? '经典系列' : '轻巧系列',
        spec,
        material,
        color,
        '件',
        Number(layers),
        pieces,
        safety
      )
      return { code, layers: Number(layers), pieces }
    })
    const positions = []
    for (const area of ['A1', 'A2', 'B1', 'B2']) {
      for (let n = 0; n < 8; n++) {
        const code = area + '-0' + (1 + Math.floor(n / 4)) + '-0' + (1 + (n % 4)) + '-01'
        db.prepare(
          'INSERT INTO location(code,area,maxLayers,maxHeight,capacity,maxWeight,active) VALUES (?,?,?,?,?,?,?)'
        ).run(code, area, 8, 165, 180, 360, 1)
        positions.push(code)
      }
    }
    const sources = ['涂装一线', '抛光工序', '成型二线', '终检工序']
    const make = (index, pos, days, status = '待包装') => {
      const p = catalog[index % 8]
      const qty = p.layers * p.pieces
      const receipt = inbound(
        db,
        who,
        {
          product: p.code,
          location: positions[pos],
          productionDate: today(-days - (index % 3)),
          source: sources[index % 4],
          separator: ['瓦楞纸板', '蓝色保护布', '白色泡棉'][index % 3],
          layers: p.layers,
          piecesPerLayer: p.pieces,
          qty,
          height: 26 + 14 * p.layers,
          weight: Math.round(qty * 1.25 + 7),
          status
        },
        now(-days)
      )
      return {
        ...receipt,
        version: 1,
        recipient: '张宁',
        target: '包装 ' + (1 + (index % 3)) + ' 线',
        nonFifo: true
      }
    }
    // 已清空的历史堆垛仍保留其单据、库位与流水。
    for (let i = 0; i < 30; i++) {
      const age = 46 - i
      const row = make(i, i % 32, age)
      changeStock(db, who, row, 'CK', now(-age + 1))
    }
    const occupied = [0, 1, 2, 4, 5, 7, 8, 9, 11, 12, 14, 16, 17, 18, 19, 21, 23, 24, 26, 28, 29, 31]
    const ages = [3, 5, 1, 10, 0, 2, 7, 1, 6, 12, 4, 0, 2, 3, 9, 4, 0, 14, 3, 2, 1, 5]
    for (const [i, pos] of occupied.entries()) {
      const row = make(i, pos, ages[i], i === 2 || i === 10 ? '待检' : i === 16 ? '暂停' : '待包装')
      if ([1, 6, 11, 18].includes(i))
        changeStock(db, who, { ...row, qty: 9 + i }, 'CK', now(-Math.max(0, ages[i] - 1)))
      if (i === 5)
        changeStock(
          db,
          who,
          { ...row, qty: row.qty - 2, layers: 5, reviewer: '陈禾', note: '复核后补记盘亏' },
          'PD',
          now(-1)
        )
      if (i === 13)
        addBatch(
          db,
          who,
          {
            ...row,
            confirmed: true,
            newBatch: '',
            source: '终检工序',
            productionDate: today(-1),
            layers: 1,
            qty: 12,
            piecesPerLayer: 12,
            height: 117,
            weight: 101,
            note: '同规格玻璃盖，顶层独立批次'
          },
          now(-1)
        )
      if (i === 19) db.prepare('UPDATE stack SET label=? WHERE stack=?').run('', row.stack)
    }
    audit(db, who, '初始化', '演示库', '已载入模拟的前道工序与包装领用记录')
  })
}
