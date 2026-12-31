# 桌面界面与资源来源

品牌名 **Mendhaev WMS**，中文全称为“炊具半成品智能摆放与库存管控平台”。主要使用环境为电脑浏览器和教室投影。

![1440 × 900 的桌面看板实测截图](./brand-preview.png)

## 信息布局

- 顶部按工作台、协同办公、仓储作业、库存查询、基础资料和系统管理分组，左侧保留常用入口，可展开全部导航。快捷键 Ctrl+K 搜索功能或堆垛。
- 看板优先展示在库、待包装、位置占用、预警，再展示托盘分布、库龄、收发趋势与预警分类。图表与指标可以打开对应明细。
- 库区地图以地面托盘为单位，按 A1、A2、B1、B2 示意分区。单批显示层件数和合计。拆垛显示满层乘每层件数加顶层余量。混垛按堆垛显示总量，点击后按批次查看。
- 台账使用可排序表格、分页与右侧抽屉。转入、领用和盘点采用左侧录入、右侧单据核对，过账前再次确认。低高度桌面窗口缩小间距，保留常用操作。
- 电脑端按浏览器实际可用高度布局。窗口较矮时，看板将数值与指标名并排，地图将图例与标题并排，侧栏根据角色显示最多十个常用入口。明细较长时可向下滚动，右侧核对区和确认按钮保持可用。手机只做基本兼容。
- 车间账号登录后直接填写申请，质检员先看待检垛，默认仓库岗位先看库区看板。标题旁问号打开当前页说明和可搜索的仓储名词。消息标记已读与业务办理分别执行。
- 审批中心用右侧抽屉展示申请、交接人、分配清单或盘点差异。办理按钮固定于底部。涉及库存变动时再次核对数量。消息和待办在页面可见时每 15 秒刷新。
- 状态使用文字和颜色共同区分。预警详情提供后续处理入口。占道由人员登记、复核和解除，系统不推断现场是否发生占道。
- 导航和登录页保留 Mendhaev 原标识，图形后使用固定白色底板，深色模式也能辨认黑色圆章。图片、浏览器图标、插画和业务图标均随站点发布。
- 标签突出堆垛、托盘位、半成品形态、批次、生产日期、层件数和状态。二维码只包含站内定位链接，访问时仍须登录。混垛按批次打印。

## 复用与许可

| 资源 | 项目中的用途 | 来源与许可 |
| --- | --- | --- |
| Art Design Pro v3.0.2 开源版 | 部分 SCSS 主题、菜单样式、配色变量、Element Plus 覆盖和登录插画 | [上游版本](https://github.com/Daymychen/art-design-pro/tree/v3.0.2) · [MIT 声明](../web/public/licenses/art-design-pro.txt) |
| Vue、Vue Router、Element Plus | 页面、路由、表单、表格、抽屉、对话框与状态控件 | [Vue](https://github.com/vuejs/core) · [Vue Router](https://github.com/vuejs/router) · [Element Plus](https://github.com/element-plus/element-plus) · MIT |
| Remix Icon 4.8.0 | 使用 @iconify-json/ri 1.2.10，构建时提取实际用到的图标 | [4.8.0](https://github.com/Remix-Design/RemixIcon/tree/v4.8.0) · [该版本 Apache-2.0 声明](../web/public/licenses/remix-icon.txt) |
| Iconify Vue | 离线渲染图标 | [Iconify](https://github.com/iconify/iconify) · MIT |
| ECharts | 库龄环形图、收发趋势折线图 | [Apache ECharts](https://github.com/apache/echarts) · Apache-2.0，附 NOTICE 与 d3 声明 |
| qrcode.vue | 标签的 SVG 二维码 | [qrcode.vue](https://github.com/scopewu/qrcode.vue) · MIT |
| Express | 业务 API 与本机页面服务 | [Express](https://github.com/expressjs/express) · MIT |
| Mendhaev 标识 | 品牌图片和两种浏览器图标 | 来自项目方提供的品牌资产，原权利人保留权利 |

业务页面和交互围绕半成品暂存开发。项目复用开源主题及资源，未使用商业 X 版。具体依赖版本见 [package-lock.json](../web/package-lock.json)。构建时 [notices.mjs](../web/scripts/notices.mjs) 汇集随包许可及版权声明，产物位于 `dist/licenses/THIRD_PARTY_NOTICES.txt`，保留许可目录随版本分发。
