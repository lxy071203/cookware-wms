# 数据模型

数据库用 SQLite，启用外键、WAL 日志和 5 秒写锁等待。初始化和约束以 [schema.sql](../web/server/schema.sql) 为准。已有数据文件由 [openDb](../web/server/db.mjs) 补齐兼容字段。使用 12 张表，过账按一次操作一个批次明细处理。

## 实体关系

```mermaid
erDiagram
  ACCOUNT ||--o{ SESSION : signs_in
  ACCOUNT o|--o{ OPERATION_LOG : records
  ACCOUNT ||--o{ DOCUMENT : posts
  ACCOUNT ||--o{ REQUEST_RECORD : submits
  PRODUCT ||--o{ LOT : identifies
  LOCATION ||--o{ STACK : holds_over_time
  STACK ||--|{ STACK_ITEM : contains
  LOT ||--o{ STACK_ITEM : split_across
  STACK_ITEM ||--|{ INVENTORY_TXN : changes
  LOCATION ||--o{ INVENTORY_TXN : recorded_at
  DOCUMENT ||--|{ INVENTORY_TXN : posts
  DOCUMENT o|--o| DOCUMENT : reverses
```

位置与堆垛是一对多历史关系。局部唯一索引限制同一位置最多一垛在场。堆垛明细用 `(stack, batch)` 定位。单据头和流水分开记录，流水承担单据明细功能。`sequence` 独立分配业务编号。

## 表与约束

| 表 | 核心字段与约束 |
| --- | --- |
| `account` | 主键 id，username 忽略大小写唯一，displayName、passwordHash、role、active。角色为 admin、keeper 或 reader |
| `session` | 主键 id，userId、csrf、expires。会话有效期 8 小时，修改密码、变更角色或停用用户会撤销相应会话 |
| `operation_log` | 主键 id，userId、operator、createdAt、action、subject、detail。记录身份、动作、对象和说明 |
| `product` | 主键 id，code 唯一。名称、类别、形态、系列、规格、材质、颜色、单位、标准层数、每层件数、安全库存、启用状态 |
| `location` | 主键 code，area、maxLayers、maxHeight、capacity、maxWeight、active。编码包含区、排、列和位 |
| `lot` | 主键 batch，关联 product，保存 productionDate 和 source。重复使用同批次须核对产品、生产日期和来源 |
| `stack` | 主键 stack，关联 location。inboundAt、separator、height、weight、status、label、note、version、present、obstructionNote。非空标签号唯一 |
| `stack_item` | 主键 (stack, batch)，piecesPerLayer、layers、qty、inboundAt。件数和层数均非负，同时为零或同时为正 |
| `document` | 主键 number，kind、createdAt、userId、operator、note、target、recipient、reviewer、reversalOf。原单最多被红冲一次 |
| `inventory_txn` | 主键 txn，关联 orderNo、(stack, batch)、过账时的 location。保留数量、层数、高度和重量的前后值。afterQty = beforeQty + change |
| `request_record` | 主键 (userId, endpoint, requestKey)，保存请求摘要 digest 与成功回执 receipt。一个请求只产生一次库存变化 |
| `sequence` | 主键 name，value 在事务内递增。TP 号全局递增，LOT、RK、CK、PD、HC、LS 按日期编号 |

## 核算示例

- 单批 6 层，每满层 12 件，初始 72 件。领 17 件后 55 件，余 4 个满层和 7 件顶层。此时按层领 1 层，应领出 7 件。
- 手工数量和满层合计不同须备注原因。特殊摆放按实际登记的层数与总件数显示，领用时按件操作。
- 同垛多批时，容量按总件数和总层数校验。各批独立过账，位置占用按堆垛计数，所有明细归零才释放。
- 移垛更新在场位置及版本并记录操作日志。历史流水保留过账时的位置。盘点差异等于实盘减账面。直接更新或删除历史单据和流水会被触发器拒绝。
- 库存按批次明细求和，应等于同一口径下所有流水变动量之和。收发存中的调整量含 PD、HC。趋势图只统计仍有效的 RK、CK。

## 核对用的只读 SQL

按半成品对比余额与流水。结果为空表示没有差额。

```sql
WITH stock AS (
  SELECT b.product, sum(i.qty) AS qty
  FROM lot b JOIN stack_item i ON i.batch=b.batch
  GROUP BY b.product
), changes AS (
  SELECT b.product, sum(t.change) AS net
  FROM lot b JOIN inventory_txn t ON t.batch=b.batch
  GROUP BY b.product
)
SELECT p.code, coalesce(s.qty,0) AS balance, coalesce(c.net,0) AS net
FROM product p
LEFT JOIN stock s ON s.product=p.code
LEFT JOIN changes c ON c.product=p.code
WHERE coalesce(s.qty,0)<>coalesce(c.net,0);
```
