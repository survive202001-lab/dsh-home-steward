# 鲸鱼小管家 · Whale Home Steward

一个**本地优先、零第三方依赖**的 DeepSeek Harness（DSH）原生插件：把家庭伙食预算、冰箱库存、菜谱、采购清单、SQLite 价格记忆和每日活动热力图放在本机。数据默认不上传、不调用模型、不自动抓价、不自动下单。

> 当前版本：**v0.2.0 本地预览**。适合自用、体验和二次开发；请先备份自己的数据，不要把它当作权威账务或食品安全依据。

## 安装

### 从 GitHub 安装

在 DSH 中通过插件市场/GitHub 安装 `survive202001-lab/dsh-home-steward`，或使用当前 DSH 版本支持的 CLI（参数以本机 `dsh plugin --help` 为准）：

```powershell
dsh plugin --profile desktop add github:survive202001-lab/dsh-home-steward
```

安装后请**完全退出并重新启动 DSH**（从托盘/任务栏退出，再打开）。**单纯刷新页面不够**：前端可能已经显示新的「混合模式」按钮，但后台仍运行上一版校验，点击会报：

```text
mode 只能是 home（居家）或 work（工作）
```

遇到这个报错，说明后端还是旧版本，请重启整个 DSH。启动后从侧栏打开「鲸鱼小管家」。

### 本地开发与测试

需要 **Node.js 22.5+**（SQLite 价格记忆依赖内置 `node:sqlite`）。

```powershell
node --test --test-isolation=none test/core.test.js test/privacy-and-offline.test.js test/plugin-and-cli.test.js test/price-memory.test.js test/ui-profile-dashboard.test.js
node bin/steward.js --help
npm run demo:price-memory
```

`demo:price-memory` 只使用系统临时目录，不会碰真实账本。

## 三种模式

| 模式 | 冰箱库存与菜谱推荐 | 预算、账本、采购、自动化任务 | 活动热力图 |
|---|---|---|---|
| 🏠 居家模式 `home` | 启用 | 启用 | 本地聚合显示 |
| 💼 工作模式 `work` | **不启用**（不是清零或删除） | 启用，可记录工作支出与工作偏好 | 本地聚合显示 |
| 🧩 混合模式 `mixed` | 启用 | 启用；日常与工作偏好分别保存 | 本地聚合显示 |

- 三模式都保留已有账本数据；工作模式不把食材库存混入工作视图。
- 默认是居家模式。切换模式会写入本机 profile 并保留备份。
- 混合模式同时启用两边能力，适合既要管家里饭菜、又要记工作任务和预算的人。

## 界面

侧栏「鲸鱼小管家」是一个原生 React 嵌入页，不加载 iframe，也不自行访问外部服务。

- **每日活动热力图**：按可配置的每月起始日聚合（默认 26 日，可改为 1–31）。点击有记录的日期，可查看当天发生的库存变动、支出、采购、任务等本地事件。
- **每月起始日**：直接改数字即可重排周期与热力图，保存后持久化。
- **当前概览**：本月预算、当前模式、计划与自动化任务摘要。
- **冰箱现有库存**：仅居家/混合模式启用；过期和临期只按记录的到期日判断。
- **自动化任务**：展示本地计划任务，便于知道每天/每次采购日的动作。
- **角色口吻（可选）**：只影响表达风格；默认留空。它不会篡改账目、库存或证据，也不把助手伪装成真人。
- **本地数据刷新**：页内按钮只重新读取本地 API，不会触发联网或模型调用。

热力图是对本机已记录事件的汇总视图，不追踪系统活动、不读取浏览记录、不上传播送。没有记录的日子不会编造数据。

## 功能

### 1. 预算与账本

- 按月设预算、记支出、记退款；金额以“分”为整数计算，避免浮点误差。
- 净花费 = 支出 − 退款；超预算时直接提示。
- 区分「实际支付」「计划支出」「参考价」「优惠前金额」，不把预计当已花。

### 2. 冰箱库存

- 支持数量、单位、批次、到期日、最低库存、存放位置。
- 同名同单位同到期日同位置可合并；消耗时优先用较早到期的批次。
- 过期、临期、低库存提醒。
- 用户实盘更正是最高优先级；写入后重新读取校验。

### 3. 菜谱与按库存推荐

- 手动添加家常菜谱、食材和步骤。
- `recipe_suggest` 只匹配本地**未过期**库存，并列出缺料；不会假装短缺食材已经买到了。
- 仓库不捆绑任何第三方付费菜谱数据。发布版只带小管家的通用技能协议，不包含作者个人收藏或家庭偏好。

### 4. 采购清单与提醒

- 待买项按时段分组；买完后可回填实价并选择是否入库。
- 可配合 DSH 的定时任务，按采购日提醒；本插件自身不自动付款、不自动下单。

### 5. 本地价格记忆与购买偏好

- SQLite 表 `price_observations` 与 `item_aliases`：追加式历史、TTL、待复核标记、别名查询。
- 查询先读本地有效缓存；过期或条件价缺失时返回需搜索/OCR 或待复核，不冒充实时有货。
- 叮咚价格必须提供 `addressTag` 与 `morning/night`，不同地址或时段不混在一起作为常价。
- 带「低至」「2 件预估」「券后」「会员」等条件的数字不会直接写入可直接使用的当前价；保留原文、来源与备注。
- `purchase_preferences.json` 只读查询，必须显式 `confirmed` 才能作为已确认偏好；支持草稿。拒绝疑似真实地址、电话、账号、Cookie、密钥等敏感字段。
- 这只是个人价格记录工具，不是叮咚/京东官方接口，也不保证价格时效或可购买。

## 本地数据

默认在插件可写的本地 `data/` 目录下；可用环境变量或 CLI 参数覆盖：

| 数据 | 默认文件 | 覆盖方式 |
|---|---|---|
| 账本、库存、菜谱、采购、提醒、设置 | `data/home-steward.json` | `HOME_STEWARD_DATA` 或 `--data` |
| 价格记忆 SQLite | `data/price_db.sqlite` | `HOME_STEWARD_PRICE_DB`、`--price-db` 或工具参数 |
| 购买偏好 | `data/purchase_preferences.json` | `HOME_STEWARD_PREFERENCES`、`--preferences` 或工具参数 |

Schema 版本比代码新时拒绝打开，避免降级覆盖。损坏时可回退最近的 `data/backups/` 备份。

> 不要把真实账本、偏好、截图、数据库或备份提交到 Git/公开索引。仓库的 `.gitignore` 已排除这些运行数据。

## CLI 与工具

- 插件会话工具：`bluefish_home_steward_query`（`action` + `payload`），随本插件提供。
- 命令行：`node bin/steward.js --help` 查看所有 action 和 JSON 示例。
- 开发时可直接 `import { HomeSteward } from './src/steward.js'`。
- 插件当前对外工具名保留 `bluefish_home_steward_query` 以兼容已保存的调用说明；这是一个历史命名，不影响在别处安装使用。

### 常用命令示例

```powershell
node bin/steward.js budget_set '{"month":"2026-12","totalYuan":350}'
node bin/steward.js expense_add '{"amountYuan":23.5,"category":"买菜","note":"晚饭食材"}'
node bin/steward.js inventory_add '{"name":"鸡蛋","quantity":6,"unit":"个","expiresAt":"2026-12-30"}'
node bin/steward.js recipe_add '{"title":"番茄炒蛋","ingredients":[{"name":"番茄","quantity":2,"unit":"个"},{"name":"鸡蛋","quantity":2,"unit":"个"}],"steps":["炒蛋","下番茄合炒"]}'
node bin/steward.js overview
```

PowerShell 里 JSON 参数用单引号包住、内部双引号直接写即可。

## 技能（Skill）

仓库附带一份通用操作协议：[`skills/whale-home-steward/SKILL.md`](skills/whale-home-steward/SKILL.md)。它强调本地事实源、先读后写、证据边界、隐私不出屏和账实区分，可配合本插件使用；插件自身功能不依赖该文件。若希望对话模型自动按此协议工作，请按当前 DSH 版本将文件放入/安装到你的 profile 技能目录。

## 隐私、离线与限制

- 核心账本、库存、热度聚合、偏好查询全部在本机完成；运行时不发起网络请求、不需要 API Key。
- 公开仓库只包含代码、测试、通用技能说明和文档；不包含任何真实订单、价格观测、地址别名、家庭预算、截图、个人偏好或浏览器 Cookie。
- 本项目不提供也不声称官方京东/叮咚 API；历史截图 OCR、录制抽帧、价格抓取不在发布包内。
- 价格记忆与购买偏好是独立的本地辅助模块；插件不会因为历史购买记录就把某个品牌当作你唯一的选择。
- 见 [docs/PRIVACY.md](docs/PRIVACY.md) 和 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 开发与贡献

- 纯 ESM、零第三方运行时依赖；UI 为 `client.js` 中的原生 React 组件。
- 插件通过 `cordis.patch.yml` 注入工具与 Web API；`client.js`、`lib/index.js`、`bin/steward.js` 是主要入口。
- 提交前请运行全部测试，并用 `npm pack --dry-run` 检查不会把个人数据打入包。
- 修改源码后，当前桌面需要**真正重载主机插件或完全重启 DSH**；只刷新前端会出现版本错位。改完后请按 README 安装步骤再验证一次。

## 许可

代码以 [MIT License](LICENSE) 发布。`skills/whale-home-steward/SKILL.md` 为通用操作说明，随本项目一并提供。

---

如果这个插件帮你把家里的一日三餐管得更从容，欢迎在 GitHub 提 issue 分享使用场景或改进建议。
