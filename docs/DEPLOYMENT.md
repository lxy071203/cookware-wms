# 本机与独立实例部署

## 本机快速演示

在仓库的 `web` 目录执行。已验证的环境为 Node.js 24.19.0。Node.js 20 缺少本项目使用的内置 SQLite 模块。

```sh
npm ci
npm run build
npm test
npm run demo
```

浏览器访问 <http://127.0.0.1:5186/>，选择库管员、管理员、只读用户、生产车间、包装车间、质检员或仓库主管。Windows 用户可双击 `start-demo.cmd`。如本机含多个版本，可将环境变量 `WMS_NODE_DIR` 设置为 Node.js 24 可执行文件所在目录。关闭服务用 Ctrl+C。首次演示自动生成 `.data/demo.sqlite`，重启不会重复装入数据。

## 正式登录模式

选择一个空的持久化目录作为 `WMS_DATA_DIR`，放在网站静态根目录以外，限制为服务账号可访问。先完成上面的依赖安装和构建。按实际需要选择一种初始化方式。

| 命令 | 空库的初始化结果 |
| --- | --- |
| `npm run init` | 只创建 admin，随机密码仅在初始化终端显示一次 |
| `npm run init -- --sample` | 装入模拟业务数据，创建 admin、keeper、reader 三个随机密码账号。初始密码只输出一次 |
| `npm run init -- --sample --passwords-stdin` | 从标准输入读取含 admin、keeper、reader 的 JSON 对象。可另传 production、packing、quality、supervisor。密码必须独立且为 16 至 128 个字符。此方式不输出密码，仅能用于空库 |

已有账号库由管理员在「系统管理 → 用户管理」新增岗位人员，角色在「角色权限」中配置。初始化前确认运行目录和数据库路径。不要把初始化结果写进构建日志或仓库。登录后从账户菜单修改密码。正式库文件名为 `warehouse.sqlite`。已有账号时常规初始化保留原数据。正式模式不显示本机演示快捷入口。

面向独立实例的环境变量如下。配置完成后执行 `npm start` 或 `node server/index.mjs`。

| 变量 | 用途 |
| --- | --- |
| `WMS_PORT` | 本机回环监听端口，默认 5186 |
| `WMS_DATA_DIR` | 数据库所在目录，默认 `web/.data`，线上应显式指定独立持久化路径 |
| `WMS_ORIGIN` | 对外 HTTPS 源，例如 `https://wms.example.org`，不带末尾斜杠。写操作检查该值，HTTPS 模式启用 Secure Cookie |
| `NODE_ENV` | 部署时设置为 `production` |

## 发布包

```sh
npm run lint
npm run build
npm test
npm run test:ui
npm run package:server
```

打包脚本需要 tar。产物为 `.data/releases/wms.tar.gz`，包含前端、服务端、运行依赖和后端测试。脚本按锁文件选择 Express 依赖，拒绝本地数据、常见密钥文件及原生二进制依赖。若将来新增服务端依赖，须相应更新脚本。发布包不含 Node.js 运行时。目标机器需单独安装并校验对应运行时，解包后可使用 `node --test tests/*.test.mjs` 验证。

## 同源站点与恢复

1. 备份当前站点配置与静态版本。仅向浏览器提供 `dist`，使用独立低权限账号运行后端，监听回环地址。用独立服务管理进程和数据目录。
2. 仅将 `/api/` 交给后端，允许 GET、HEAD、POST。页面和静态资源仅允许 GET、HEAD。单页应用深层路径回落到 index.html，找不到的静态资源返回 404。
3. 网关启用 HTTPS，保留限速与安全响应头。登录页面和静态资源可以直接访问。业务查询和修改均须应用登录。网关覆盖真实来源地址，保留 Origin 和 Cookie。盘点请求需考虑网关正文大小限制，超限时分区办理。
4. 验证配置语法后平滑加载。分别复核未登录时的业务保护、登录、角色、静态文件和持久化。确认相邻站点服务状态不变。
5. 备份活跃 SQLite 数据库使用 SQLite 在线备份接口。核验备份的完整性与外键，保存在受限目录。直接复制活跃数据库主文件可能遗漏 WAL 中的记录。
6. 应用回退时切回上一版本和对应网关配置。若涉及不兼容的数据库迁移，先停止业务写入并保留当前数据，再评估恢复方案。回退网页无需清空库存。

## 从三种角色升级

先用数据库副本跑新版本的 `openDb`。校验原有表内容、账号编号和口令摘要、有效会话、库存与流水，检查 `PRAGMA integrity_check` 和 `PRAGMA foreign_key_check`。实际切换前暂停该实例的写入，再备份一次。新版本会自动补齐角色定义和协同表，保留现有用户。正式库不会自动新增岗位账号，成功启动后按需创建。切勿将新角色的数据库直接交给只认识三种角色的旧版本使用。
