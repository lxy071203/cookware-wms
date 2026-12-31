# 系统架构与核心流程

Mendhaev WMS 管理单一待包装半成品暂存区。区域、托盘位、堆垛、批次逐层定位。一个批次可拆到多个托盘，一个堆垛可按层分开记录同款不同批次。

```mermaid
flowchart LR
  Browser["电脑浏览器"] --> Web["同源站点"]
  Web --> UI["Vue 页面与静态资源"]
  Web --> API["Express 接口"]
  API --> Auth["会话、角色、来源与请求校验"]
  Auth --> Query["台账、预警与导出"]
  Auth --> Work["申请、消息与岗位审批"]
  Work --> Post["过账与基础资料维护"]
  Work --> DB
  Auth --> Post
  Post --> DB[(SQLite)]
  Query --> DB
```

本机由一个 Node 进程提供页面与接口。部署版由 HTTPS 网关提供静态文件，代理同源 `/api/` 请求。后端只监听回环地址，数据目录独立于发布文件。演示规模下采用单进程和 SQLite，业务数量以件为单位。切换到其他数据库时必须重新验证唯一占用约束、事务隔离、锁和条件更新。

## 账号与演示隔离

正式实例在 SQLite 中保存全站开关，默认关闭。开启时单进程创建独立的内存库，装入预设数据和七个练习岗位。服务端按登录方式签发会话，并用对应库里的会话记录校验身份和权限。库存、报表、日志、角色和密码重置沿用同一套业务路由，分别绑定到各自的库。练习日志不记录访客 IP。

全站开关只接受正式管理员操作。切换时注销操作者当前会话，其他正式会话继续工作。关闭后销毁练习库和其中的会话，重开后使用新样例。重启服务时会按已保存的开关状态重新初始化。若未来改为多进程部署，需另行设计共享练习库与跨进程会话撤销机制。

## 业务闭环

```mermaid
flowchart TD
  A["前道工序结束"] --> B["录入半成品、批次与堆垛"]
  B --> C{"空位可用且符合容量与安全限值？"}
  C -- 否 --> B
  C -- 是 --> D["转入 RK · 占用托盘位"]
  D --> E["台账与地图"]
  E --> F{"待包装？"}
  F -- 否 --> G["核实状态并记录原因"]
  G --> E
  F -- 是 --> H["推荐最早可领批次"]
  H --> I["核对领用件数和去向，改选时提示并留痕"]
  I --> J["包装领用 CK"]
  E --> K["实盘与复核 PD"]
  J --> L{"整垛余量为零？"}
  K --> L
  L -- 是 --> M["释放位置，原单可追溯"]
  L -- 否 --> E
```

## 岗位协作

```mermaid
sequenceDiagram
  participant P as 生产车间
  participant K as 仓库
  participant Q as 质检
  participant B as 包装车间
  P->>K: 转入申请 SQ
  K->>K: 确认位置与实测值，生成 RK
  K->>Q: 整垛待检
  Q->>K: 合格后可领，异常先暂停
  B->>K: 申请领用半成品和件数
  K->>K: 按生产日期跨垛分配并核对
  K->>B: 生成 CK，发回办理结果
```

申请、驳回、撤回和消息已读都不改库存。办理人必须与申请人为不同账号。盘点差异及解除暂停交给主管或其他获授权复核人，红冲最终审批仅限管理员。审批和过账共用一个事务。现场直接转入、领用保留独立入口，车间已提申请的同一批业务应从审批中心办理。

## 一致性

1. 服务端对已登录账号检查角色。库存写操作以账号、业务类型和请求键查重。相同请求重放返回原回执，内容不同则拒绝。
2. `BEGIN IMMEDIATE` 后重新读取批次、库存、托盘位和堆垛版本。版本变化、超领、占位冲突或安全校验未通过时退回。
3. 在同一个事务中改动堆垛与批次明细、生成单据和流水、写操作日志、保存请求回执。任一步失败整笔回滚。
4. 更新时按版本和原余量进行条件校验。在场位置还有唯一索引约束，单据与流水由触发器阻止修改和删除。
5. 按生产日期、转入时间、堆垛号和批次号排序。手工选用较晚批次时必须确认，记录中保留推荐堆垛与批次。
6. 仓储作业以件数为最终核对值。部分领用后按每满层件数折算剩余层数。高度和重量随层数或件数估算，界面标注估算。对特殊摆放应实盘复核。
7. 红冲由有权人员申请，另一名管理员复核，只允许原堆垛位置及余量仍能对应的最近一次转入或领用。恢复占用前重新检查位置和限值。红冲追加反向流水。

8. 包装领用申请在审批时重算全部推荐行，逐行校验堆垛、批次、版本、件数。实际发料按批次分别生成 CK，任一行失败整笔回滚。
9. 分区或全库盘点复核时还要检查范围内的明细集合，确保没有新增或漏盘。混垛按整垛核算最终安全限值。一张盘点单可含多条差异，也可只保留无差异盘点结果。
10. 前端路由、菜单与按钮按授权显示。服务端每次读取当前角色的有效权限。改密、停用、角色变动和改权会撤销受影响的会话。仓库作业按请求键去重，审批另有处理状态检查。

## 代码入口

| 层次 | 文件 |
| --- | --- |
| 页面入口与角色路由 | [main.ts](../web/src/main.ts)、[router.ts](../web/src/router.ts)、[Layout.vue](../web/src/components/Layout.vue) |
| 仓储表单与台账 | [warehouse](../web/src/views/warehouse)、[StackManage.vue](../web/src/components/StackManage.vue) |
| 地图和看板 | [WarehouseMap.vue](../web/src/views/WarehouseMap.vue)、[Overview.vue](../web/src/views/Overview.vue) |
| 账户设置与演示开关 | [MendhaevAccount.vue](../web/src/components/MendhaevAccount.vue)、[demo.mjs](../web/server/demo.mjs) |
| 登录、权限与 HTTP | [app.mjs](../web/server/app.mjs)、[index.mjs](../web/server/index.mjs) |
| 过账与管理 | [posting.mjs](../web/server/posting.mjs)、[management.mjs](../web/server/management.mjs) |
| 数据与初始化 | [schema.sql](../web/server/schema.sql)、[db.mjs](../web/server/db.mjs)、[seed.mjs](../web/server/seed.mjs) |
| 角色、工作流和库存事务 | [access.mjs](../web/server/access.mjs)、[workflow.mjs](../web/server/workflow.mjs)、[workflow-stock.mjs](../web/server/workflow-stock.mjs) |
| 车间、审批与质检 | [MendhaevRequest.vue](../web/src/views/MendhaevRequest.vue)、[MendhaevDecision.vue](../web/src/components/MendhaevDecision.vue)、[MendhaevQuality.vue](../web/src/views/MendhaevQuality.vue) |
| 查询与导出 | [queries.mjs](../web/server/queries.mjs)、[period.mjs](../web/server/period.mjs)、[insights.ts](../web/src/insights.ts) |

[数据库说明](DATABASE.md) · [接口字典](API.md) · [验收步骤](TESTING.md)
