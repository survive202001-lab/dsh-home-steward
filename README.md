# 鲸鱼小管家 · Whale Home Steward

一个**本地优先、零第三方运行依赖**的 DeepSeek Harness（DSH）原生插件：把家庭伙食预算、冰箱库存、菜谱、采购清单、SQLite 价格记忆和每日活动热力图放在本机，并新增**前日消耗确认打卡、工作用量三方案复盘与可选健康膳食检查**。内置 **HowToCook 373 道公开文字菜谱**，可离线检索并按现有库存推荐。数据默认不上传、不自动抓价、不自动下单。

> 当前版本：**v0.4.0**。适合自用、体验和二次开发；请先备份自己的数据，不要把它当作权威账务、医疗建议或食品安全依据。

## 安装前要求与环境说明（v0.4.0）

### 1. 版本与平台

| 组件 | 要求 | 说明 |
|---|---|---|
| DSH | **`>=0.3.0-rc.5 <0.4.0`**（`engines.dsh`） | 原生侧栏 UI、`/api/bluefish-home-steward/*` 与工具入口使用该版本的 `dsh.client`、`ctx.webServer`、`ctx.tools` 能力。v0.3.0 已在 **DSH 0.3.0-rc.5 Windows 桌面端**真实加载、交互；v0.4.0 沿用同一接口并通过自动回归。低于 0.3.0-rc.5 或 0.4.x 未验证，安装器可能拒绝。 |
| Node.js | **`>=22.5`**（`engines.node`） | 价格记忆使用内置 `node:sqlite`。DSH 自带运行时可直接运行插件；独立 CLI/测试才需要本机 Node。当前验证环境为 Node 26，最低版本未单独回归。 |
| 操作系统 | **Windows 11 已实测** | v0.3 真机验收为 Windows 11；v0.4.0 自动回归与打包在 Windows 完成，新界面首次升级仍需完全重启后确认；Linux/macOS 未实测，命令请按平台替换路径。 |
| 包格式 | 纯 ESM、免构建、零 npm 运行依赖 | 不执行安装脚本、不启动本地服务、不需要编译原生模块。 |

### 2. 开启的对话与运行环境

- **安装/更新后必须完全退出并重新启动 DSH**：从托盘或任务栏彻底退出（只关窗口不算）→ 重新打开 → 从侧栏打开「鲸鱼小管家」。只刷新页面可能只换前端，后台仍是旧版本；如果出现「混合模式」按钮却报 `mode 只能是 home（居家）或 work（工作）`，或 v0.4 的新卡片不出现/保存报旧校验错误，说明后台进程尚未重启，请彻底退出 DSH 后重新打开。看到新界面后，确认三模式、打卡、用量、健康卡片与热力图。
- 对话里需要允许使用工具 **`bluefish_home_steward_query`**，并允许它读写你指定的本地数据目录。普通 DSH 标准模式即可；**不需要**开启自由浏览器、电脑控制、联网搜索或云端模型。小管家运行时零网络请求、不调用付费接口。
- 界面是 DSH **宿主内嵌原生面板**，不是独立网页或服务器。DSH 桌面端/Web 需支持包内的 `dsh.client` 客户端与 `webServer` 注入；手机端及其他客户端未实测。
- 数据目录要可写；可用 `HOME_STEWARD_DATA`、`HOME_STEWARD_PRICE_DB`、`HOME_STEWARD_PREFERENCES` 或 CLI 参数指向自己的私有目录。**一个数据文件只供一个 DSH 进程写入**，不要多开同时写同一份账本。升级前请备份。
- 不要把真实账本、SQLite、偏好、截图、个人菜谱或技能 references 放入公开包。

### 3. 建议配套插件与各自作用

这些**都不是运行硬依赖**；只装本插件也能记账、查库存、使用 373 道内置菜谱和看热力图。按需安装即可：

| 建议插件 | 作用 | 是否必需 |
|---|---|---|
| **dshmarket**（插件市场） | 在 DSH 内搜索/安装本插件、查看更新提示（可能需要网络）。不会替小管家查询价格。 | 推荐用于安装与更新；非运行必需 |
| **@liustack/modlens**，或已配置且启用的视觉模型 | 让助手读取你发来的购物/订单/食材截图后按事实录入。小管家不自动截屏、不自动 OCR，也不自动把截图写进库存。 | 可选；纯文字记账不需要 |
| **dsh-mobile-plugin**（或兼容手机端插件） | 在手机上查看 DSH 提醒、打开小管家页面并对照打卡；数据仍由运行 DSH 的电脑提供。 | 可选；不是硬依赖，电脑关闭时不能后台打卡 |
| **dsh-test-framework** | 需要做需求/冒泡测试或数据库造数时提供测试框架。本项目自带 `node --test` 回归不依赖它。 | 可选；仅测试用途 |
| **GitHub 控制台**（若已安装） | 维护者发布版本、检查仓库与 Release。普通用户不需要。 | 可选；仅发布维护 |

不建议再叠加另一套带独立库存/采购清单的菜谱插件，否则容易出现两份库存、两份菜单。本插件已内置 HowToCook 文字菜谱，无需安装 `dsh-cookbook`。

完整下载、升级、三模式、打卡、工作用量、健康检查、备份/卸载和常见问题见 [下载与使用说明](docs/发布与下载使用说明.md)。

## 安装与运行

### 从 GitHub 安装

在 DSH 插件市场/GitHub 安装 `survive202001-lab/dsh-home-steward`，或用当前 DSH 支持的 CLI：

```powershell
dsh plugin --profile desktop add github:survive202001-lab/dsh-home-steward
```

**安装或更新后完全重启 DSH**，再从侧栏打开「鲸鱼小管家」。如果当前插件已在运行，升级前请先备份数据目录并退出 DSH。

### 本地开发与测试

需要 Node.js 22.5+；在仓库根目录执行：

```powershell
npm test
node bin/steward.js --help
node bin/steward.js recipe_search '{"query":"土豆","source":"builtin","limit":5}'
npm run demo:price-memory
```

`npm test` 共 **36 项**（7 个测试文件），全部使用临时目录。`demo:price-memory` 只写系统临时目录，不会碰真实账本。跑 HowToCook 测试时需用 `HOWTOCOOK_SOURCE` 指向你本地的 `dsh-cookbook@1.0.2` 菜谱快照；只读公开文字数据即可。若在受限 Windows 沙箱中 `npm` 子进程无法启动，可直接运行：

```powershell
node --test --test-isolation=none test/core.test.js test/privacy-and-offline.test.js test/plugin-and-cli.test.js test/price-memory.test.js test/ui-profile-dashboard.test.js test/vnext.test.js test/howtocook.test.js
```

## 三种模式

| 模式 | 冰箱库存与菜谱推荐 | 预算、账本、采购、自动化任务 | 活动热力图 |
|---|---|---|---|
| 🏠 居家模式 `home` | 启用 | 启用 | 本地聚合显示 |
| 💼 工作模式 `work` | **不启用**（不是清零或删除） | 启用，可记录工作支出与工作偏好 | 本地聚合显示 |
| 🧩 混合模式 `mixed` | 启用 | 启用；日常与工作偏好分开保存 | 本地聚合显示 |

- 三模式都保留已有账本数据；工作模式不把食材库存混入工作视图，也不允许库存写入。
- 默认是居家模式。切换模式写入本机 profile 并保留备份。
- 混合模式同时启用居家与工作能力。

## 界面

侧栏「鲸鱼小管家」是原生 React 嵌入页，不使用 iframe，也不访问外部服务。

- **每日活动热力图**：按可配置的每月起始日聚合（默认 26 日，可改为 1–31），点击有记录的日期可查看当天库存变动、支出、采购、任务等本地事件；没有记录的日子保持空白。
- **当前概览**：本月预算、当前模式、计划与自动化任务摘要；v0.4 工作/混合模式会显示用量复盘卡。
- **冰箱现有库存**：仅居家/混合模式启用；过期和临期只按已录入的到期日判断。
- **前日消耗确认卡**：仅居家/混合模式启用；列出待确认计划，确认后才扣库存，同日重复确认会被拒绝。
- **工作用量计划卡**：仅工作/混合模式显示；可选 A/B/C 三种方案并查看进度，没有可信数据时显示不可用，不填假 0。
- **健康膳食卡**：仅居家/混合模式显示且默认关闭；开启后由助手对新排/调整菜单调用检查，列出蔬菜/蛋白质/水果覆盖及例外。
- **自动化任务**：展示本地计划任务，便于知道每天/每次采购日的动作。
- **角色口吻（可选）**：只影响表达风格，默认留空；不篡改账目、库存或证据，不伪装真人。
- **本地刷新**：只重新读取本地 API，不触发联网或模型调用。

热力图是本地账本事件的汇总视图，不追踪系统活动、不读取浏览历史、不向外传输。

## 功能

### 0. v0.4.0 消耗打卡、工作用量复盘与健康膳食

- **前日消耗确认**：`checkin_plan_set` 只记某天计划食材，不扣库存；次日先读 `checkin_list`/`dashboard.checkins.pending`，向用户确认后才调用 `checkin_confirm`。同一日期只能确认一次；未吃/外食/换菜用实际食材或 `checkin_skip`，不替用户猜。工作模式不启用食物打卡。
- **工作用量计划**：仅工作/混合模式。
  - A `monthly_reference`：月度总上限+每日参考；
  - B `daily_monthly`：每日上限+月度上限；
  - C `stage`：按当前生效阶段预算，阶段不重叠；
  - 单位 `yuan` 或 `tokens` 分开计算；`work_usage_record` 记手动或本地快照增量，`work_usage_review` 给已用/剩余/进度/预计落点。无本周期同单位数据或未启用对应阶段时返回不可用，不编 0；暂停/切换保留历史。工作用量与伙食预算完全分账，不读聊天正文、不上传。
- **健康膳食**：默认关闭，仅居家/混合可开。`health_check` 对新排/调整的 `days` 检查蔬菜、蛋白质、水果；不确定食材先问，果汁不算水果；非空 `exception` 只算有原因，不等于达标；不追溯旧账、不重排已确认菜单、不做医疗诊断。
- **本地与后台边界**：不自动读取聊天/系统用量、不自动弹后台提醒、不自动扣库存；打卡设置时间只是本地配置，提醒需外层 DSH 定时任务或用户打开页面。自动算的只是进度/检查结果。
- **重启**：安装/更新后完全退出并重启 DSH，再打开侧栏核对 v0.4 卡片。详细命令示例与手动记录见 [下载与使用说明](docs/发布与下载使用说明.md)。

### 1. 预算与账本

- 按月设置预算、记录支出和退款；金额以“分”为整数计算。
- 净花费 = 支出 − 退款；超预算直接提示。
- 区分「实际支付」「计划支出」「参考价」「优惠前金额」，不把预计当已花。

### 2. 冰箱库存

- 支持数量、单位、批次、到期日、最低库存、存放位置。
- 同名同单位同到期日同位置可合并；消耗时优先用较早到期批次。
- 过期、临期、低库存提醒；使用者实盘更正优先于推算。

### 3. 菜谱与库存推荐（HowToCook 373 道内置 + 个人菜谱）

```powershell
node bin/steward.js recipe_search '{"query":"土豆","source":"builtin","limit":10}'
node bin/steward.js recipe_list '{"source":"builtin","category":"素菜","limit":5}'
node bin/steward.js recipe_add '{"title":"番茄炒蛋","ingredients":[{"name":"番茄","quantity":2,"unit":"个"},{"name":"鸡蛋","quantity":2,"unit":"个"}],"steps":["番茄切块，鸡蛋打散","先炒蛋再合炒"]}'
node bin/steward.js recipe_suggest '{"limit":3,"maxMissing":2}'
```

- **HowToCook 373 道**：来自开源项目 `Anduin2017/HowToCook`（The Unlicense），静态整理为 `data/howtocook-recipes.json` 随包分发，离线可读；质量口径为 **10 类、3,748 条用料、3,520 步**。
- 原始用量保留在 `amountRaw`；可归一的数量给出 `quantity/unit`，无法可靠归一的 22 条非标准写法不猜造克数；2 条源记录没有食材，可浏览/检索但不参与“按库存可做”推荐。
- **个人菜谱**存在本机账本，可增删；内置菜谱只读，不能通过 `recipe_remove` 删除，升级插件时随之更新。`recipe_list`/`recipe_search` 默认合并两者并保留 `source` 标记，可用 `source=personal|builtin|all` 分开；支持 `query`（标题、分类、简介、用料名）、`category`、`offset`/`limit`。
- **按库存推荐**只匹配本地未过期库存，并列出缺料；支持 g/kg/斤/两、mL/L、个/枚/只等换算，通用食材名可匹配带品种/工艺前缀的库存名，但不会把番茄酱当成番茄，也不会假装买了没有的食材。结果使用会用到临期库存等提示。
- 来源、处理方式与 Unlicense 全文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

### 4. 采购清单与提醒

- 待买项按 `morning`/`night`/`any` 分组；同名同单位同时段会合并。
- 买完后可回填实付价并选择是否入库；重复标记同一采购条目不重复增加库存。
- 可配合 DSH 定时任务在采购日提醒；本插件自身不自动付款、不自动下单。

### 5. 本地价格记忆与购买偏好

- SQLite 表 `price_observations` 与 `item_aliases`：追加式历史、TTL、待复核标记、别名查询。
- 查询先读本地有效缓存；过期或条件价缺失时返回需搜索/OCR 或待复核，不冒充实时有货。
- 叮咚价格必须提供 `addressTag` 与 `morning/night`，不同地址或时段不混为常价。
- 带「低至」「2 件预估」「券后」「会员」等条件的数字不会直接写入当前价；保留原文、来源与备注。
- `purchase_preferences.json` 只读查询，必须显式 `confirmed` 才作为已确认偏好，支持草稿；拒绝疑似真实地址、电话、账号、Cookie、密钥等敏感字段。
- 它是个人记录工具，不是叮咚/京东官方接口，不保证价格时效或可购买。

## 本地数据

默认在插件可写的本地 `data/` 下，可用环境变量或 CLI 覆盖：

| 数据 | 默认文件 | 覆盖方式 |
|---|---|---|
| 账本、库存、个人菜谱、采购、提醒、设置 | `data/home-steward.json` | `HOME_STEWARD_DATA` 或 `--data` |
| 价格记忆 SQLite | `data/price_db.sqlite` | `HOME_STEWARD_PRICE_DB`、`--price-db` 或工具参数 |
| 购买偏好 | `data/purchase_preferences.json` | `HOME_STEWARD_PREFERENCES`、`--preferences` 或工具参数 |
| 模式/月起始日/口吻 | `data/steward-profile.json` | 插件数据目录下 |

Schema 版本比代码新时拒绝打开，避免降级覆盖；损坏时可回退最近的 `data/backups/` 备份。内置 HowToCook 快照是唯一随仓库公开的 `data/` 文件，其它本地运行数据、备份、日志都被 `.gitignore` 排除。

## CLI 与工具

- 插件会话工具：**`bluefish_home_steward_query`**（`action` + `payload`），随插件提供。
- 命令行：`node bin/steward.js --help`；所有 action 与 payload 与工具一致。
- v0.4.0 共 **39 个 action**（在 v0.3 的 28 个基础上新增 v0.4 打卡/用量/健康动作）。`recipe_list` 不带参数返回个人 + 内置合并列表；`recipe_remove` 只作用于个人菜谱。
- 插件在会话中可直接用自然语言调用，例如：“设这个月伙食预算 350 元”“冰箱有 6 个鸡蛋 26 号到期，记一下”“按现在库存推荐两个菜，最多缺 2 样料”。无需另开模型或浏览器。
- v0.4 也可说：“昨天计划的鸡蛋和馒头都吃了”“今天工作用量手动记 3.5 元”“把健康膳食打开，帮我检查明天的菜单”。

## 技能（Skill）

仓库附带通用操作协议 [`skills/whale-home-steward/SKILL.md`](skills/whale-home-steward/SKILL.md)（v1.1）：先读本地事实源再给建议、账实分开、证据边界和隐私约定，并说明“先计划→用户确认→才扣库存”、三种工作用量方案、健康例外和两本账分账。插件功能不依赖该文件；要让助手按协议工作，可按当前 DSH 版本把它安装到你的 profile 技能目录。公开版只带通用说明，不含个人接线和家庭偏好。

## 隐私、离线与限制

- 核心账本、库存、热度聚合、偏好查询、HowToCook 检索与推荐都在本机完成；运行时不发起网络请求、不需要 API Key。
- 公开仓库只包含代码、测试、通用技能协议、公开 HowToCook 文字数据/许可和文档；不含任何真实订单、价格观测、地址别名、家庭预算、截图、个人菜谱、个人偏好或 Cookie。
- 不提供官方京东/叮咚接口；历史截图 OCR、录屏抽帧、价格抓取不在发布包内。
- 价格记忆与购买偏好是独立本地辅助模块，不因历史购买就替使用者锁定品牌。
- 详细边界见 [docs/PRIVACY.md](docs/PRIVACY.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 开发与贡献

- 纯 ESM、零第三方运行时依赖；UI 是 `client.js` 里的原生 React 组件；插件通过 `cordis.patch.yml` 注入工具与 Web API。
- HowToCook 快照由 `scripts/import-howtocook.mjs` 从开发者本地安装的 `dsh-cookbook@1.0.2` 的 `data/recipes.json` 静态生成，**运行时不下载**。重建时须显式传入来源，例如：`node scripts/import-howtocook.mjs <path-to-dsh-cookbook/data/recipes.json>`（或设 `HOWTOCOOK_SOURCE`）；上游是 `Anduin2017/HowToCook`（Unlicense），不要重新分发图片或未确认许可的第三方数据。
- 提交前请运行全部 36 项测试，并执行 `npm pack --dry-run` 检查文件清单不含个人数据。
- v0.4.0 发布资产包含修好的完整源码/客户端/测试、通用技能与下载说明；不包含开发者本地 DSH 配置、个人账本、截图、偏好数据或临时数据库。
- 修改代码后，当前 DSH 桌面需要**完全重启**以换新主机端与前端，不能只刷新页面；然后在侧栏「鲸鱼小管家」验收。

## 许可

本项目代码以 [MIT License](LICENSE) 发布；内置 HowToCook 文字菜谱按 [The Unlicense](THIRD_PARTY_NOTICES.md) 提供，二者分别适用。

如果这个插件帮你把一日三餐管得更从容，欢迎在 GitHub 提 issue 分享使用场景或改进建议。
