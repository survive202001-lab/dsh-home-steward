// 鲸鱼小管家：DSH 工具入口。
// 工具只转交本地离线规则、JSON 与本机 SQLite 文件；不访问网络、不读取浏览器 Cookie/登录态。
import { createSteward } from '../src/steward.js'
import { fetchDeepSeekAccountBalance, saveCachedAccountBalance } from '../src/dsh-usage.js'

export const name = 'home-steward'
// webServer is part of the stock DSH host. Keeping it explicit lets the
// native UI expose its same-origin local API while the tool remains offline.
export const inject = ['tools', 'webServer']

const ACTIONS = [
  'profile_get',
  'profile_update',
  'dashboard',
  'overview',
  'budget_set',
  'budget_status',
  'expense_add',
  'refund_add',
  'inventory_add',
  'inventory_consume',
  'inventory_remove',
  'inventory_list',
  'reminders',
  'price_add',
  'price_list',
  'price_backfill',
  'recipe_add',
  'recipe_list',
  'recipe_search',
  'recipe_remove',
  'recipe_suggest',
  'shopping_add',
  'shopping_list',
  'shopping_set_status',
  'price_memory_init',
  'price_memory_add',
  'price_memory_query',
  'price_memory_history',
  'price_memory_alias_add',
  'preference_get',
  'preference_list',
  'checkin_plan_set',
  'checkin_confirm',
  'checkin_skip',
  'checkin_list',
  'work_usage_plan_set',
  'work_usage_record',
  'work_usage_review',
  'account_balance_refresh',
  'health_check',
]

const UI_ACTIONS = new Set(['checkin_plan_set', 'checkin_confirm', 'checkin_skip', 'checkin_list', 'work_usage_plan_set', 'work_usage_record', 'work_usage_review', 'health_check'])

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    action: { type: 'string' },
    summary: { type: 'string' },
    data: { type: 'object', additionalProperties: true },
    notice: { type: 'string' },
  },
  required: ['ok', 'action', 'summary', 'data'],
}

// v0.2 native steward UI and local API.

function renderResult(_args, value) {
  const lines = [String(value?.summary ?? '小管家操作完成。')]
  if (value?.notice) lines.push('', String(value.notice))
  lines.push('', '```json', JSON.stringify(value?.data ?? {}, null, 2), '```')
  return [{ type: 'text', text: lines.join('\n') }]
}

export function apply(ctx, config = {}) {
  const makeSteward = () => (typeof config.createSteward === 'function' ? config.createSteward() : createSteward())
  const refreshAccountBalance = async () => {
    const account = typeof ctx.get === 'function' ? ctx.get('deepseekAccount') : null
    const balance = await fetchDeepSeekAccountBalance(account)
    if (!balance.available) {
      return { ok: false, action: 'account_balance_refresh', error: { code: balance.code || 'BALANCE_UNAVAILABLE', message: balance.reason || '账号余额暂不可用。' } }
    }
    let persisted = false
    let persistNotice = ''
    try {
      persisted = saveCachedAccountBalance(makeSteward().accountBalanceFile, balance)
      if (!persisted) persistNotice = '；本次余额能显示，但缓存未启用或无法保存，刷新页面后需重新同步'
    } catch {
      persistNotice = '；本次余额能显示，但本地缓存写入失败，刷新页面后需重新同步'
    }
    return {
      ok: true,
      action: 'account_balance_refresh',
      summary: `账号余额已同步：${balance.currency} ${balance.totalBalance.toFixed(2)}`,
      data: { balance, persisted, notice: persistNotice.replace(/^；/, '') },
    }
  }
  ctx.tools.register({
    name: 'bluefish_home_steward_query',
    description:
      '鲸鱼小管家工具。按 action 管理月度预算与支出、冰箱库存、叮咚/京东/线下手动参考价快照、家常菜谱、采购清单和提醒；checkin_plan_set/checkin_confirm/checkin_skip/checkin_list 打卡前一天实际消耗，只有用户明确确认才扣库存且只扣一次；work_usage_plan_set/work_usage_record/work_usage_review 管理工作用量计划与本地手动/快照复盘，不记入伙食预算；混合模式下 dashboard/overview/work_usage_review 另附 mixedSummary：生活账与工作账分账记录、一起安排，两者同为人民币元时合计可安排，单位不同/未设预算/不可用时明说不能合计；account_balance_refresh 仅在用户要刷新 DeepSeek 账号余额时，通过 DSH 已登录的官方账号服务读取最新余额并本地缓存，不读取、不保存凭据或账号标识；health_check 检查每天蔬菜/蛋白质/水果覆盖，例外不算达标。SQLite 价格记忆 price_memory_* 支持手动追加观测、按 item_key/平台/地址/时段查未过期本地价，命中返回 cached，过期才返回 search_or_ocr；购买偏好 preference_* 只读。不联网搜索、不调用模型、不自动抓价、不声称实时有货；拒绝疑似真实地址、电话、账号、Cookie、密钥字段；居家/工作/混合模式、每日活动热力图和角色口吻均在本地处理。返回 {ok, action, summary, data, notice}。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ACTIONS,
        description:
          '要执行的动作。overview=总览；budget_set/budget_status 预算；expense_add/refund_add 记账；inventory_add/inventory_consume/inventory_remove/inventory_list 库存；reminders 提醒；checkin_plan_set 存计划食材（不扣库存），checkin_confirm 在用户二次确认后按到期早优先扣库存，checkin_skip 跳过不扣，checkin_list 查看昨日待确认；work_usage_plan_set 设置/切换/暂停工作用量计划（monthly_reference / daily_monthly / stage，单位 yuan 或 tokens），work_usage_record 手动或本地快照记一笔，work_usage_review 自动复盘；account_balance_refresh 通过 DSH 官方账号服务刷新 DeepSeek 账号余额；health_check 检查饮食三类覆盖；price_add/price_list/price_backfill 旧版 JSON 参考价快照；recipe_add/recipe_list/recipe_search/recipe_remove/recipe_suggest 菜谱（内置 HowToCook 373 道，可 search 查标题/食材/分类）；shopping_add/shopping_list/shopping_set_status 采购清单；price_memory_init 初始化 SQLite 价格库；price_memory_add 手动追加价格观测（itemName/variant/spec/platform/unit/price/category/capturedAt 等）；price_memory_query 先查本地未过期价，返回 cached 或 search_or_ocr；price_memory_history 查追加历史；price_memory_alias_add 登记别名；preference_get/preference_list 只读购买偏好。',
      },
      payload: {
        type: 'object',
        description:
          '动作参数。旧版金额字段用 *Yuan（最多两位小数），数量字段 quantity+unit，日期 YYYY-MM-DD，时间 capturedAt 用 ISO。新价格记忆例：{"itemName":"仓鼠粮","variant":"侏儒","spec":"500g","platform":"jd","unit":"袋","price":29.9,"category":"packaged"}；查询 {"itemName":"仓鼠粮 侏儒 500g","platform":"jd"}；叮咚必须带 addressTag 与 morning/night。category：fresh 24h、packaged 14 天、household 30 天；带低至/券后/会员价等条件的记录不会把该数字当当前价。未提供 required 的 payload 时传 {}。',
      },
    },
    output: { schema: OUTPUT_SCHEMA, render: renderResult },
    async execute(args, exec) {
      if (exec?.signal?.aborted) throw new Error('小管家操作已取消')
      if (args.action === 'account_balance_refresh') return refreshAccountBalance()
      return makeSteward().dispatch(args.action, args.payload ?? {})
    },
  })

  // The native UI rides on the same local service as the tools. No network,
  // model call, browser cookie, or personal-data upload is involved.
  const API = '/api/bluefish-home-steward'
  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > 65536) {
        reject(new Error('BODY_TOO_LARGE'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
  const json = (res, status, body) => {
    if (!res.headersSent) {
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'private, no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
    }
    res.end(JSON.stringify(body))
  }
  async function systemTasks() {
    if (typeof ctx.get === 'function') {
      try {
        const svc = ctx.get('schedule')
        if (svc && typeof svc.catalog === 'function') {
          const raw = await svc.catalog()
          const list = Array.isArray(raw) ? raw : []
          return { available: true, tasks: list.map((e) => ({
            id: String(e.id ?? ''),
            title: String(e.name ?? e.title ?? '自动化任务'),
            enabled: e.enabled ?? e.active ?? null,
            status: String(e.status ?? ''),
            nextRunAt: e.nextRunAt ?? e.nextFireAt ?? null,
          })) }
        }
      } catch {}
    }
    return { available: false, tasks: [] }
  }
  async function handle(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      if (req.method === 'GET' && (url.pathname === `${API}/dashboard` || url.pathname === API)) {
        const offset = Number(url.searchParams.get('offset') || 0)
        const result = makeSteward().dispatch('dashboard', { periodOffset: Number.isInteger(offset) ? offset : 0 })
        const schedule = await systemTasks()
        return json(res, 200, { ok: true, ...result.data, schedule })
      }
      if (req.method === 'POST' && url.pathname === `${API}/profile`) {
        const raw = await readBody(req)
        if (!raw || raw.length > 16384) return json(res, 413, { ok: false, error: { code: 'BODY_TOO_LARGE', message: '请求过大' } })
        let patch
        try { patch = JSON.parse(raw) } catch { return json(res, 400, { ok: false, error: { code: 'INVALID_JSON', message: '请求不是有效 JSON' } }) }
        const result = makeSteward().dispatch('profile_update', patch)
        return json(res, 200, result)
      }
      if (req.method === 'POST' && url.pathname === `${API}/action`) {
        const raw = await readBody(req)
        if (!raw || raw.length > 65536) return json(res, 413, { ok: false, error: { code: 'BODY_TOO_LARGE', message: '请求过大' } })
        let body
        try { body = JSON.parse(raw) } catch { return json(res, 400, { ok: false, error: { code: 'INVALID_JSON', message: '请求不是有效 JSON' } }) }
        if (!body || typeof body.action !== 'string' || !UI_ACTIONS.has(body.action)) {
          return json(res, 403, { ok: false, error: { code: 'ACTION_NOT_ALLOWED', message: '该动作不由页面直接调用' } })
        }
        const result = makeSteward().dispatch(body.action, body.payload ?? {})
        return json(res, 200, result)
      }
      if (req.method === 'POST' && url.pathname === `${API}/account/balance/refresh`) {
        const result = await refreshAccountBalance()
        return json(res, result.ok ? 200 : 503, result)
      }
      return json(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '未找到该本地入口' } })
    } catch (error) {
      return json(res, 400, { ok: false, error: { code: error?.code || 'ERROR', message: error?.message || '操作失败' } })
    }
  }
  if (ctx.webServer?.register) {
    const register = () => {
      const dispose = ctx.webServer.register({ kind: 'prefix', path: API, handler: handle })
      return () => { try { dispose?.() } catch {} }
    }
    if (typeof ctx.effect === 'function') ctx.effect(register)
    else {
      const cleanup = register()
      if (typeof ctx.on === 'function') ctx.on('dispose', cleanup)
    }
  }
}
