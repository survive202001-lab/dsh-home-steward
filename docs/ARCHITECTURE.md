# 架构概览

## 模块

| 文件 | 作用 |
|---|---|
| `lib/index.js` | DSH 插件入口；注册 `bluefish_home_steward_query` 工具、生命周期与嵌入式前端入口 |
| `src/store.js` | 账本 JSON 的读取、写入、版本、损坏与备份 |
| `src/steward.js` | 预算、支出/退款、库存、菜谱、采购清单、参考价等业务动作 |
| `src/profile.js` | 居家/工作/混合模式、每月起始日与可选口吻的本地持久化（带备份） |
| `src/dashboard.js` | 把本地账本、库存、采购、任务与日期记录聚合成热力图/概览 payload |
| `src/howtocook.js` | 加载并缓存随包分发的只读 HowToCook 静态文字菜谱，供检索、浏览与库存匹配 |
| `src/price-memory.js` | SQLite 价格观测与别名、TTL、条件价、来源复核规则 |
| `src/preferences.js` | 购买偏好的只读加载、草稿/确认状态与字段校验 |
| `src/money.js`、`src/validate.js` | 金额解析（分）、错误类型与输入校验 |
| `src/cli.js`、`bin/steward.js` | 命令行工具与帮助文档 |
| `client.js` | 原生 React 嵌入式页面；不放 iframe、不直接访问外网 |
| `scripts/import-howtocook.mjs` | 开发时从显式指定的 `dsh-cookbook@1.0.2` `data/recipes.json` 重建公开静态菜谱快照；不在运行时下载 |

## 数据与状态

1. **账本 JSON** 是预算/库存/菜谱/采购/提醒的事实源，版本不兼容或损坏时拒绝静默覆盖。
2. **价格 SQLite** 与账本分离，保留追加历史；查询只返回有效本地缓存或明确的缺口状态。
3. **Profile** 与账本分开，切换模式不会清空库存或账本。
4. **活动热力图** 是从上述本地记录派生的只读视图：每个本地日期列出发生过的库存变动、支出/采购/计划等事件。它不是遥测，也不由模型生成。
5. **HowToCook 内置菜谱** 是公开的只读静态数据（`data/howtocook-recipes.json`，文字版，Unlicense）；个人菜谱仍存在账本 JSON 中，两者只读合并返回，不互相覆盖。内置菜谱来源见 `THIRD_PARTY_NOTICES.md`。

## 模式约束

- `home`：预算 + 库存 + 菜谱 + 采购 + 日常偏好。
- `work`：预算 + 工作相关记录；**不启用**库存与菜谱库存推荐，但不清空居家数据。
- `mixed`：两边能力同时可用；日常与工作偏好分开保存，不自动混在一起。
- 默认 `home`；每月起始日默认 26，可配置 1–31。

## 安装与升级注意

`client.js` 和 `lib/index.js` 分别进入渲染端/主机端模块。更新后若只刷新页面，渲染端可能已经是新版而主机端仍是旧模块，导致新控件调用旧校验并报错。因此：

1. 更新/重装后**完全退出并重新启动 DSH**；
2. 打开侧栏「鲸鱼小管家」，确认当前模式、热力图、库存与预算均加载；
3. 切换一次模式并刷新验证持久化；
4. 若有问题，按 `data/backups/` 中自动备份恢复 profile/账本。

版本支持口径：`package.json` 声明 DSH `>=0.4.0-rc.1 <0.5.0`、Node.js `>=22.5`（原生依赖内置 `node:sqlite` 与 ESM）。当前在 DSH 0.4.0-rc.1 Windows 桌面端运行并验证；Linux/macOS 与其他 DSH 版本未实测。安装/更新后必须完全重启 DSH；刷新或仅重启页面不保证主机端模块换新。

**客户端模块 id 必须等于安装包名。** `client.js` 第一段 `window.__ModuleLoader__.load({ id: '…' })` 的 `id` 要和 DSH 实际加载的包名一致：npm 发布包是 `@survive202001-lab/dsh-home-steward`，本地工作区包名是 `@bluefish/dsh-home-steward`。把发布包文件同步回本地工作区（或反向同步）时**必须同时改回对应包名**；否则 DSH 启动后找不到客户端模块，整个侧边栏「页面」分组和小管家入口会消失，而服务端工具仍然可用。

## 测试

- `test/core.test.js`：账本、库存、菜谱推荐、采购、备份；
- `test/price-memory.test.js`：SQLite 两表、TTL、条件价、地址/时段、偏好确认、隐私字段；
- `test/privacy-and-offline.test.js`：离线/隐私边界与三模式约束；
- `test/ui-profile-dashboard.test.js`：三模式、热力图起止日聚合与本地 HTTP/session 路径；
- `test/howtocook.test.js`：HowToCook 数据完整性/去重/来源、用量归一原文保留、个人与内置合并检索且内置只读、库存推荐与来源标记；
- `test/plugin-and-cli.test.js`：DSH 工具注册、配方检索入口、中止信号与 CLI。

全部测试使用临时目录；运行 `npm test`（共 50 项，9 个测试文件）。当前验证环境 Node.js 26，Node.js 22.5 为声明的最低运行版本，未单独逐版本回归。
