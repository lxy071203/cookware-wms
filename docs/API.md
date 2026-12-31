# WMS 接口与综合看板字段

所有路径以站点根目录为基准。同源 HTTP 接口使用 JSON。站点有外层访问验证时先完成该验证，再以 WMS 账号登录。综合看板建议使用只读用户，在库存报表下载 JSON。请勿把账号、Cookie 或防伪令牌放入前端配置、示例文件或共享链接。

## 只读数据

| 方法和路径 | 内容 |
| --- | --- |
| `GET /api/session` | 当前用户、当前会话防伪令牌与本机演示标志，未登录时 user 为空 |
| `GET /api/overview` | 快照生成时间、半成品、位置、堆垛与预警 |
| `GET /api/products` · `GET /api/locations` | 半成品含在库汇总，托盘位含当前堆垛号 |
| `GET /api/stacks` | 在场且数量大于零的批次明细。查询筛选和分页由页面执行 |
| `GET /api/transactions` | 全部已过账流水，含盘点、红冲和历史位置 |
| `GET /api/exports/warehouse` | 任务三 JSON 快照，含流水。删除操作人、复核人、领用人、自由备注和占道说明，保留业务来源、去向与异常类型 |
| `GET /api/exports/products.csv` | 半成品在库汇总 |
| `GET /api/exports/stacks.csv` | 在场堆垛明细 |
| `GET /api/exports/transactions.csv` | 库存流水，包含操作人和备注，仅供授权人员使用 |
| `GET /api/users` · `GET /api/logs` | 管理员查询用户和最近 1,000 条操作日志 |

快照和 CSV 在请求时读取。看板进入页面、恢复可见和业务变更时刷新，可见期间每 30 秒自动刷新。时间按中国标准时间 UTC+8 记录，日期为 YYYY-MM-DD，时间精确到秒。外部使用已下载文件时需重新导出才能获取新数据。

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

| 路径，均为 POST | 用途 | 权限 |
| --- | --- | --- |
| `/api/inbounds` · `/api/mix` | 新垛转入、同款追加批次 | 库管员和管理员 |
| `/api/outbounds` · `/api/stocktakes` | 包装领用、盘点 | 库管员和管理员 |
| `/api/reversals` | 红冲已过账转入或领用单 | 管理员 |
| `/api/stacks` | 移垛、补码、调整状态、登记或解除占道 | 库管员和管理员 |
| `/api/products` · `/api/locations` | 维护半成品、托盘位 | 库管员和管理员 |
| `/api/users` | 管理账号、角色、启用状态和重置口令 | 管理员 |

前五个过账端点要求 `Idempotency-Key`。同一份输入在失败重试时复用请求键。修改已有堆垛时按当前明细提交 version，红冲按原单号核对。400 表示输入不合规则，401 表示需要登录，403 表示权限或来源校验未通过，409 表示库存、唯一性或版本冲突，429 表示请求过于频繁。
