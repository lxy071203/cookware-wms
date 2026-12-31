# WMS 接口与综合看板字段

所有路径以站点根目录为基准。同源 HTTP 接口使用 JSON。进入登录页后用 WMS 账号登录。综合看板建议使用只读用户，在库存报表下载 JSON。请勿把账号、Cookie 或防伪令牌放入前端配置、示例文件或共享链接。

## 只读数据

| 方法和路径 | 内容 |
| --- | --- |
| `GET /api/session` | 当前用户、会话防伪令牌、demo（演示环境）、demoEnabled（快捷入口可用）、localDemo（本机预览）。未登录时 user 为空 |
| `GET /api/request-products` | 只返回申请所需品种资料。领用申请岗另可见 available 可领件数 |
| `GET /api/workflows` | 依申请人、办理人及角色返回可见 items、待办 pending 和未读 unread。可处理的领用申请携带实时 allocations |
| `GET /api/metrics` | 用于分析的精简流水，含 kind、change、createdAt、product、reversed，不含人员和单据备注 |
| `GET /api/roles` | 管理员查询角色、权限含义、依赖、默认值和已分配账号数 |
| `GET /api/overview` | 快照生成时间、半成品、位置、堆垛与预警 |
| `GET /api/products` · `GET /api/locations` | 半成品含在库汇总，托盘位含当前堆垛号 |
| `GET /api/stacks` | 在场且数量大于零的批次明细。查询筛选和分页由页面执行 |
| `GET /api/transactions` | 全部已过账流水，含盘点、红冲和历史位置 |
| `GET /api/exports/period.csv?from=YYYY-MM-DD&to=YYYY-MM-DD` | 按过账日期计算期初、转入、领用、盘点及红冲调整、期末，含两端日期，允许留空 |
| `GET /api/exports/warehouse` | 任务三 JSON 快照，含流水。删除操作人、复核人、领用人、自由备注和占道说明，保留业务来源、去向与异常类型 |
| `GET /api/exports/products.csv` | 半成品在库汇总 |
| `GET /api/exports/stacks.csv` | 在场堆垛明细 |
| `GET /api/exports/transactions.csv` | 库存流水，包含操作人和备注，仅供授权人员使用 |
| `GET /api/users` · `GET /api/logs` | 管理员查询用户和最近 1,000 条操作日志 |

读取台账和指标需库存查询权，完整流水另需流水权。导出需报表与导出权，含流水明细的 CSV 和 JSON 还需流水权。综合快照同时去除库位备注。可见页面的消息与待办每 15 秒更新。快照和 CSV 在请求时读取。看板进入页面、恢复可见和业务变更时刷新，可见期间每 30 秒自动刷新。时间按中国标准时间 UTC+8 记录，日期为 YYYY-MM-DD，时间精确到秒。外部使用已下载文件时需重新导出才能获取新数据。

## warehouse.json 字典

| 字段 | 含义与聚合口径 |
| --- | --- |
| `generatedAt` | 快照生成时间 |
| `products[]` | code 编码，name、category、form、series、spec、material、color、unit 分别表示名称、类别、形态、系列、规格、材质、产品颜色、单位。qty 为全库在库量，safetyStock 为最低库存 |
| `locations[]` | code 位置，area 分区，active 启用，stack 当前堆垛号或空值。capacity 件、maxLayers 层、maxHeight cm、maxWeight kg |
| `stacks[]` | stack 与 batch 组成明细键。product 关联产品编码，location 关联位置。productionDate 生产日期，source 来源工序，inboundAt 本批转入时间 |
| `stacks[].qty` · `layers` · `piecesPerLayer` · `topQty` | 本批件数、层数、每满层件数、件数取余。余数为零表示无不满顶层。特殊摆放需按实盘记录理解 |
| `stacks[].height` · `weight` · `estimated` | 整垛高度 cm 和重量 kg。拆垛后可能为估算值。混垛时切勿跨批次累加这两项 |
| `stacks[].separator` · `label` · `status` | 隔层材料含颜色、标签号、状态。仅待包装可领用，待检与暂停仍计入在库 |
| `stacks[].age` · `partial` · `mixed` · `alerts` | 按转入日期计算的日龄、是否拆过垛、是否有多个在场批次、当前提示列表 |
| `warnings[]` | alert 类型、description 说明、product 编码、name 名称。堆垛异常还提供 stack、batch、location。低库存按启用半成品统计，其他项按堆垛和类型去重 |
| `transactions[]` | txn 流水号、order 单号、createdAt 过账时间、kind 类型、stack 堆垛、batch 批次、product 编码、location 当时位置、source 来源、target 去向 |
| `transactions[].beforeQty` · `change` · `afterQty` | 过账前、带符号变动量、结存。beforeLayers 和 afterLayers 为层数，piecesPerLayer 为每满层件数 |
| `transactions[].reversalOf` · `reversed` | 红冲单关联的原单号，原单是否已红冲。计算净变化时保留原单及反向流水，避免重复扣除 |

在库量取 stacks 的 qty 之和，堆垛数按 stack 去重。托盘位占用率等于有在场堆垛的启用位置数除以全部启用位置数。低库存缺口为安全库存减在库量，最低为零。待包装批次库龄达到 7 天计入积压。

## 写入与权限

登录用 `POST /api/login`，退出和修改密码分别用 `POST /api/logout`、`POST /api/password`。写入使用同源 JSON，并带会话 Cookie 和 `X-CSRF-Token`。登录请求在取得会话前执行。

普通登录传 `username` 和 `password`。在本机预览或全站演示已开启时也可只传 `demoRole`，取值为七个预设岗位编码之一。线上免密会话仅指向练习库。关闭模式后，新的快捷登录返回 403，已有练习会话访问业务接口返回 401。登录页、演示页面和正式管理员页面在可见时每 6 秒同步一次开关状态。

| 路径，均为 POST | 用途 | 权限 |
| --- | --- | --- |
| `/api/inbounds` · `/api/mix` · `/api/appends` | 新建堆垛、同款增加批次、同垛同批追加 | 转入收货 |
| `/api/outbounds` | 仓库现场直接发料 | 包装发料 |
| `/api/applications` | 提出生产转入或包装领用申请 | 对应的车间申请权限 |
| `/api/stocktakes` | 按 single、area 或 all 提交盘点快照，等待复核 | 库存盘点 |
| `/api/inspections` | 按堆垛登记检验。解除暂停需二次复核 | 质量检验 |
| `/api/reversals` | 提交转入或领用原单号与红冲原因 | 申请红冲 |
| `/api/decisions` | 同意、驳回、撤回 | 收发对应仓库权限，盘点与解除暂停需主管复核，红冲需管理员，撤回仅限原申请人 |
| `/api/readings` | 按 ids 标为已读 | 当前账号可见的协同记录 |
| `/api/stacks` | 移垛、补码、登记或解除占道 | 堆垛管理 |
| `/api/products` · `/api/locations` | 维护半成品、托盘位与备注 | 基础资料维护 |
| `/api/users` · `/api/roles` | 账号与角色维护、启停、配置权限 | 系统管理员 |
| `/api/password` | 传 oldPassword、password 修改本人密码，撤销本人的全部会话 | 已登录本人 |
| `/api/reset-password` | 传 id、password 重置他人密码，仅修改密码并撤销目标账号的会话 | 所在库的系统管理员 |
| `/api/demo-mode` | 传布尔值 enabled。切换后当前管理员退出，关闭时清空练习库 | 正式系统管理员 |

前九组库存与协同接口均要求 `Idempotency-Key`。同一份输入在失败重试时复用请求键。原垛作业应带 stack、batch 与当前 version。管理接口及会话接口不使用业务请求键。

- `applications` 使用 kind、product、qty、note。转入另填 productionDate、source 和可选 batch，领用另填 target。
- `decisions` 使用 id、action 和 comment。动作分别为 approve、reject、cancel。驳回必须说明原因。审批人必须与申请人不同。收货传 placement，含 location、piecesPerLayer、layers、height、weight、separator 以及可选的 stack、label 和 note。数量与满层不一致须说明。领用须回传已核对的 allocations，服务端重新计算后再过账。
- `stocktakes` 使用 scope、area、note 和 lines。分区必填 area。每行包含 stack、batch、version、qty、layers、note。差异须有行说明或整单说明。
- `inspections` 使用 stack、batch、version、status 和 note。`appends` 使用 stack、batch、version、qty、layers、height、weight、note。qty 为本次新增，layers 为本批追加后总层数，height、weight 为追加后整垛实测值。
- 400 表示输入不合规则，401 表示需要重新登录，403 表示权限或来源校验未通过，409 表示库存、唯一性或版本冲突，413 表示请求过大，429 表示请求过于频繁。
