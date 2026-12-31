import { createHash } from 'node:crypto'
import { atomic, requireThat, str } from './db.mjs'
import { can, allow } from './access.mjs'
import { addBatch, appendSameLot, changeStock, inbound } from './workflow-stock.mjs'
import { processWorkflow, workflowAccess } from './workflow.mjs'

// 原有演示数据沿用仓储层的单据生成逻辑。HTTP 接口统一使用 post() 校验权限和幂等键。
export { addBatch, changeStock, inbound }

function authorize(who, endpoint, body) {
  switch (endpoint) {
    case 'inbounds':
    case 'appends':
    case 'mix':
      return allow(who, 'inbound')
    case 'outbounds':
      return allow(who, 'outbound')
    case 'stocktakes':
      return allow(who, 'stocktake')
    case 'reversals':
      return allow(who, 'reverse')
    case 'inspections':
      return allow(who, 'quality')
    case 'applications':
      requireThat(can(who, 'applyInbound') || can(who, 'applyOutbound'), '无权提交收发申请', 403)
      return allow(who, body.kind === 'inbound' ? 'applyInbound' : 'applyOutbound')
    case 'decisions':
    case 'readings':
      return requireThat(workflowAccess(who), '无权访问协同记录', 403)
    default:
      return requireThat(false, '未找到请求的操作', 404)
  }
}

function execute(db, who, endpoint, body) {
  switch (endpoint) {
    case 'inbounds':
      return inbound(db, who, body)
    case 'appends':
      return appendSameLot(db, who, body)
    case 'mix':
      return addBatch(db, who, body)
    case 'outbounds':
      return changeStock(db, who, body, 'CK')
    default:
      return processWorkflow(db, who, endpoint, body)
  }
}

export function post(db, who, endpoint, body, key) {
  authorize(who, endpoint, body)
  const id = str(key, '请求标识', 100)
  const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  return atomic(db, () => {
    const seen = db
      .prepare('SELECT * FROM request_record WHERE userId=? AND endpoint=? AND requestKey=?')
      .get(who.id, endpoint, id)
    if (seen) {
      requireThat(seen.digest === digest, '请求标识已使用，请重新核对后提交', 409)
      return JSON.parse(seen.receipt)
    }
    const receipt = execute(db, who, endpoint, body)
    db.prepare('INSERT INTO request_record VALUES(?,?,?,?,?)').run(
      who.id,
      endpoint,
      id,
      digest,
      JSON.stringify(receipt)
    )
    return receipt
  })
}
