import { randomUUID } from 'node:crypto'
import { formatYuan, parseYuanToCents, StewardError, sumCents } from './money.js'
import { JsonStore } from './store.js'
import { PriceMemory, defaultPriceDbFile } from './price-memory.js'
import { defaultPreferencesFile } from './preferences.js'
import { ProfileStore, healthMealAvailable, inventoryEnabled, modeLabel, workUsageEnabled } from './profile.js'
import { buildDashboard } from './dashboard.js'
import { loadHowToCookRecipes } from './howtocook.js'
import { defaultAccountBalanceFile, defaultDshUsageFile, dshUsageToRecords, loadCachedAccountBalance, loadDshUsageActivity } from './dsh-usage.js'
import {
  HEALTH_GROUPS,
  WORK_PLAN_LABELS,
  healthCheck as evaluateHealth,
  loadUsageSnapshot,
  normalizeWorkUsagePlan,
  reviewWorkUsage,
} from './vnext.js'
import {
  assertNoPrivateFields,
  assertPlainObject,
  dateInTimeZone,
  daysBetween,
  finiteNumber,
  optionalText,
  parseCapturedAt,
  requireDate,
  requireMonth,
  requireText,
} from './validate.js'

export const SLOT_LABEL = { morning: '早市/上午', night: '晚间/夜市', any: '任意时段' }
export const NOTICE = '本地参考：未联网抓取叮咚或京东，价格、库存和推荐只基于你手动录入的数据；最终以下单结算页和实际库存为准。'
const ALLOWED_SLOTS = new Set(['morning', 'night', 'any'])
const ALLOWED_PLATFORMS = new Set(['叮咚', '京东', '线下', '其他'])
const ALLOWED_SHOPPING_STATUS = new Set(['open', 'bought', 'dropped'])
const PRICE_MEMORY_ACTIONS = new Set([
  'price_memory_init',
  'price_memory_add',
  'price_memory_query',
  'price_memory_history',
  'price_memory_alias_add',
  'preference_get',
  'preference_list',
])

function id(prefix) {
  return `${prefix}_${randomUUID().slice(0, 8)}`
}

function norm(value) {
  return String(value).trim().replace(/\s+/g, ' ').toLowerCase()
}

function roundQuantity(value) {
  return Math.round(value * 1000) / 1000
}

function mixedUsageText(unit, value) {
  if (unit === 'tokens') return `${Math.round(Number(value || 0)).toLocaleString('en-US')} tokens`
  return `¥${Number(value || 0).toFixed(2)}`
}

// 菜谱用的是通用食材名，库存常带品种/工艺前缀（如“原切冷冻去皮鸡胸肉”）。
// 只允许通用名作为库存名的完整后缀，或后接括号说明，避免把“番茄酱”当成“番茄”。
const INGREDIENT_ALIASES = new Map([
  ['西红柿', '番茄'],
  ['洋芋', '土豆'],
  ['马铃薯', '土豆'],
  ['包菜', '圆白菜'],
  ['卷心菜', '圆白菜'],
  ['甘蓝', '圆白菜'],
  ['地瓜', '红薯'],
  ['番薯', '红薯'],
  ['大蒜', '蒜'],
  ['蒜头', '蒜'],
  ['小葱', '葱'],
  ['香葱', '葱'],
])

function ingredientNameMatches(stockName, ingredientName) {
  const canonical = (name) => {
    const normalized = norm(name)
    return INGREDIENT_ALIASES.get(normalized) || normalized
  }
  const stock = canonical(stockName)
  const ingredient = canonical(ingredientName)
  if (!stock || !ingredient) return false
  if (stock === ingredient) return true
  if (ingredient.length >= 2 && stock.endsWith(ingredient)) return true
  if (stock.startsWith(ingredient)) {
    const rest = stock.slice(ingredient.length)
    return /^[（(【\[]/.test(rest)
  }
  return false
}

const UNIT_DIMENSIONS = new Map([
  ['g', ['mass', 1]],
  ['克', ['mass', 1]],
  ['kg', ['mass', 1000]],
  ['千克', ['mass', 1000]],
  ['公斤', ['mass', 1000]],
  ['斤', ['mass', 500]],
  ['两', ['mass', 50]],
  ['ml', ['volume', 1]],
  ['毫升', ['volume', 1]],
  ['l', ['volume', 1000]],
  ['升', ['volume', 1000]],
  ['个', ['count', 1]],
  ['枚', ['count', 1]],
  ['只', ['count', 1]],
])

function unitInfo(unit) {
  return UNIT_DIMENSIONS.get(norm(unit).replace(/\s+/g, '')) || null
}

function convertQuantity(quantity, fromUnit, toUnit) {
  if (norm(fromUnit) === norm(toUnit)) return quantity
  const from = unitInfo(fromUnit)
  const to = unitInfo(toUnit)
  if (!from || !to || from[0] !== to[0]) return null
  return roundQuantity((quantity * from[1]) / to[1])
}

function compareNullableDate(a, b) {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a.localeCompare(b)
}

export class HomeSteward {
  constructor({ dataFile, store, now, priceDbFile, preferencesFile, priceMemory, profileFile, profileStore, usageFile = process.env.HOME_STEWARD_USAGE_FILE || null, dshUsageFile = null, accountBalanceFile = null, builtInRecipes = [] } = {}) {
    this.store = store || new JsonStore(dataFile)
    this.now = now || (() => new Date())
    this.priceDbFile = priceDbFile
    this.preferencesFile = preferencesFile
    this.priceMemory = priceMemory
    this.profileStore = profileStore || new ProfileStore({ file: profileFile, now: this.now })
    this.usageFile = usageFile
    this.dshUsageFile = dshUsageFile
    this.accountBalanceFile = accountBalanceFile
    this.builtInRecipes = Array.isArray(builtInRecipes) ? builtInRecipes : []
  }

  #nowDate() {
    const value = this.now()
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) throw new StewardError('INVALID_TIME', '当前时间无效')
    return date
  }

  #today(state, date) {
    return dateInTimeZone(date, state.settings.timezone)
  }

  #save(state, date) {
    state.meta.updatedAt = date.toISOString()
    this.store.save(state)
  }

  #response(action, summary, data) {
    return { ok: true, action, summary, data, notice: NOTICE }
  }

  #allRecipes(state) {
    return [...state.recipes, ...this.builtInRecipes]
  }

  #memory() {
    if (!this.priceMemory) {
      this.priceMemory = new PriceMemory({
        dbFile: this.priceDbFile || defaultPriceDbFile(),
        preferencesFile: this.preferencesFile || defaultPreferencesFile(),
        now: this.now,
      })
    }
    return this.priceMemory
  }

  dispatch(action, payload = {}) {
    if (typeof action !== 'string' || !/^[a-z][a-z_]*$/i.test(action.trim())) {
      throw new StewardError('UNKNOWN_ACTION', '缺少或无法识别 action，请查看 README 的动作列表')
    }
    const name = action.trim().toLowerCase().replace(/-/g, '_')
    const args = assertPlainObject(payload, 'payload')
    assertNoPrivateFields(args)
    if (['inventory_add', 'inventory_consume', 'inventory_remove'].includes(name) && this.profileStore.load().mode === 'work') {
      throw new StewardError('MODE_INVENTORY_DISABLED', '当前是工作模式，不启用冰箱库存；切换到居家模式后再操作。')
    }
    if (['checkin_plan_set', 'checkin_confirm', 'checkin_skip', 'health_check'].includes(name) && this.profileStore.load().mode === 'work') {
      throw new StewardError(name === 'health_check' ? 'MODE_HEALTH_UNAVAILABLE' : 'MODE_CHECKIN_DISABLED', '当前是工作模式，不启用食物打卡或健康膳食；请切回居家或混合模式。')
    }
    if (['work_usage_plan_set', 'work_usage_record', 'work_usage_review'].includes(name) && this.profileStore.load().mode === 'home') {
      throw new StewardError('MODE_WORK_USAGE_DISABLED', '当前是居家模式，没有工作用量计划；请切到工作或混合模式。')
    }
    if (PRICE_MEMORY_ACTIONS.has(name)) return this.#memory().dispatch(name, args)
    const handlers = {
      profile_get: this.profileGet,
      profile_update: this.profileUpdate,
      dashboard: this.dashboard,
      overview: this.overview,
      budget_set: this.budgetSet,
      budget_status: this.budgetStatus,
      expense_add: (data) => this.addTransaction('expense', data),
      refund_add: (data) => this.addTransaction('refund', data),
      inventory_add: this.inventoryAdd,
      inventory_consume: this.inventoryConsume,
      inventory_remove: this.inventoryRemove,
      inventory_list: this.inventoryList,
      reminders: this.reminders,
      price_add: this.priceAdd,
      price_list: this.priceList,
      price_backfill: this.priceBackfill,
      recipe_add: this.recipeAdd,
      recipe_list: this.recipeList,
      recipe_search: this.recipeSearch,
      recipe_remove: this.recipeRemove,
      recipe_suggest: this.recipeSuggest,
      shopping_add: this.shoppingAdd,
      shopping_list: this.shoppingList,
      shopping_set_status: this.shoppingSetStatus,
      checkin_plan_set: this.checkinPlanSet,
      checkin_confirm: this.checkinConfirm,
      checkin_skip: this.checkinSkip,
      checkin_list: this.checkinList,
      work_usage_plan_set: this.workUsagePlanSet,
      work_usage_record: this.workUsageRecord,
      work_usage_review: this.workUsageReview,
      health_check: this.healthCheck,
    }
    const handler = handlers[name]
    if (!handler) throw new StewardError('UNKNOWN_ACTION', `未知动作：${action}`)
    return handler.call(this, args)
  }

  profileGet() {
    const profile = this.profileStore.load()
    return this.#response('profile_get', `当前为${modeLabel(profile.mode)}模式；每月从 ${profile.monthStartDay} 日起算`, { profile })
  }

  profileUpdate(payload) {
    const allowed = {}
    for (const key of ['mode', 'monthStartDay', 'rolePrompt', 'preferences', 'checkinSettings', 'healthMealMode', 'linkedConversationId', 'linkedConversationTitle']) if (payload[key] !== undefined) allowed[key] = payload[key]
    const profile = this.profileStore.update(allowed)
    return this.#response('profile_update', `已保存小管家设置：${modeLabel(profile.mode)}模式，月起始日 ${profile.monthStartDay} 日`, { profile })
  }

  dashboard(payload = {}) {
    const state = this.store.load()
    const date = this.#nowDate()
    const today = this.#today(state, date)
    const profile = this.profileStore.load()
    const view = buildDashboard({ state, profile, today, periodOffset: payload.periodOffset })
    const reminders = this.#reminderData(state, date, today)
    const budget = this.#budgetStatus(state, today.slice(0, 7))
    const stockEnabled = inventoryEnabled(profile.mode)
    const activeInventory = stockEnabled ? state.inventory.filter((item) => item.quantity > 0) : []
    const workEnabled = workUsageEnabled(profile.mode)
    const dshUsage = this.dshUsageFile ? loadDshUsageActivity(this.dshUsageFile) : { available: false, reason: '未启用 DSH 用量读取。', days: [] }
    const accountBalance = this.accountBalanceFile ? loadCachedAccountBalance(this.accountBalanceFile) : { available: false, reason: '未启用账号余额缓存。' }
    const checkinData = this.#checkinData(state, today, stockEnabled)
    const workReview = workEnabled ? this.#workReview(profile, state, today) : { available: false, reason: '当前为居家模式，未启用工作用量计划。', plan: null }
    const mixedSummary = this.#mixedSummary(profile, budget, workReview)
    const data = {
      today,
      generatedAt: date.toISOString(),
      profile,
      ...view,
      budget,
      inventory: activeInventory,
      alerts: stockEnabled ? { expired: reminders.expired, expiring: reminders.expiring, lowStock: reminders.lowStock } : { expired: [], expiring: [], lowStock: [] },
      shoppingOpen: state.shoppingList.filter((item) => item.status === 'open'),
      recipeCount: this.#allRecipes(state).length,
      personalRecipeCount: state.recipes.length,
      builtInRecipeCount: this.builtInRecipes.length,
      transactionCount: state.transactions.length,
      checkins: checkinData,
      workReview,
      mixedSummary,
      dshUsage,
      accountBalance,
      healthMeal: {
        available: healthMealAvailable(profile.mode),
        enabled: healthMealAvailable(profile.mode) && profile.healthMealMode === true,
        groups: HEALTH_GROUPS,
      },
    }
    return this.#response('dashboard', `${view.period.label}：${view.activeDays} 天有记录，共 ${view.totalActions} 条本地活动；${stockEnabled ? `冰箱 ${activeInventory.length} 项` : '工作模式不启用库存'}${mixedSummary ? `；混合模式：${mixedSummary.text}` : ''}`, data)
  }

  #mixedSummary(profile, budget, workReview) {
    if (profile.mode !== 'mixed') return null
    const lifeRemainingCents = budget.budgetSet && budget.remainingCents !== null ? budget.remainingCents : null
    const workAvailable = workReview?.available === true
    const workUnit = workAvailable ? (workReview.unit || 'yuan') : null
    const workRemaining = workAvailable ? Number(workReview.remaining) : null
    const canCombine = lifeRemainingCents !== null && workAvailable && workUnit === 'yuan' && Number.isFinite(workRemaining)
    const life = {
      label: '生活账（伙食）',
      month: budget.month,
      budgetSet: budget.budgetSet,
      totalText: budget.totalText,
      spentText: budget.spentText,
      remainingText: budget.remainingText,
      overBudget: budget.overBudget,
      overByText: budget.overBudget ? formatYuan(budget.overByCents) : null,
    }
    const work = {
      label: '工作账（DSH 用量）',
      available: workAvailable,
      reason: workAvailable ? null : (workReview?.reason || '尚未取得可信用量数据。'),
      unit: workUnit,
      planType: workReview?.type || workReview?.plan?.type || null,
      stageName: workReview?.stageName || null,
      period: workReview?.period || null,
      usedText: workAvailable ? mixedUsageText(workUnit, workReview.used) : null,
      limitText: workAvailable ? mixedUsageText(workUnit, workReview.limit) : null,
      remainingText: workAvailable ? mixedUsageText(workUnit, workReview.remaining) : null,
      overByText: workAvailable && Number(workReview.overBy) > 0 ? mixedUsageText(workUnit, workReview.overBy) : null,
      status: workReview?.status || null,
      statusLabel: workAvailable ? (workReview?.statusLabel || null) : '不可用',
    }
    let reason = null
    if (!budget.budgetSet) reason = '生活账本月尚未设置预算，不能计算两账合计。'
    else if (!workAvailable) reason = '工作账当前不可用，只能分别查看，不能计算两账合计。'
    else if (workUnit !== 'yuan') reason = '工作账单位是 tokens，与生活账人民币不同单位，不能相加。'
    const combined = {
      currency: 'yuan',
      available: canCombine,
      reason: canCombine ? null : reason,
      lifeRemainingYuan: canCombine ? Math.round(lifeRemainingCents) / 100 : null,
      workRemainingYuan: canCombine ? Math.round(workRemaining * 100) / 100 : null,
      remainingYuan: canCombine ? Math.round(lifeRemainingCents + workRemaining * 100) / 100 : null,
      remainingText: canCombine ? `¥${((lifeRemainingCents + workRemaining * 100) / 100).toFixed(2)}` : null,
    }
    const parts = [
      `生活账：${budget.budgetSet ? `本月已花 ${budget.spentText}，${budget.overBudget ? `超支 ${formatYuan(budget.overByCents)}` : `剩余 ${budget.remainingText}`}` : `本月已花 ${budget.spentText}，未设预算`}`,
      `工作账：${workAvailable ? `${mixedUsageText(workUnit, workReview.used)} / ${mixedUsageText(workUnit, workReview.limit)}，${workReview.statusLabel || '正常'}` : '不可用'}`,
    ]
    if (canCombine) parts.push(`两账合计可安排 ${combined.remainingText}（分账记录，一起安排、一起算）`)
    else parts.push(`暂不能合计${reason ? `：${reason}` : ''}`)
    return {
      mode: 'mixed',
      note: '生活账与工作账仍分账记录、互不填充；混合模式下两本账一起安排、一起算，只有同币种（人民币元）才合计剩余。',
      life,
      work,
      combined,
      text: parts.join('；') + '。',
    }
  }

  #budgetStatus(state, month) {
    const transactions = state.transactions.filter((item) => String(item.date).startsWith(`${month}-`))
    const spentCents = sumCents(
      transactions.filter((item) => item.type === 'expense'),
    ) - sumCents(
      transactions.filter((item) => item.type === 'refund'),
    )
    const budget = state.budgets[month] || null
    const totalCents = budget?.totalCents ?? null
    const remainingCents = totalCents === null ? null : totalCents - spentCents
    const categories = new Map()
    for (const item of transactions) {
      const signed = item.type === 'refund' ? -item.amountCents : item.amountCents
      categories.set(item.category, (categories.get(item.category) || 0) + signed)
    }
    return {
      month,
      budgetSet: budget !== null,
      totalCents,
      totalText: totalCents === null ? null : formatYuan(totalCents),
      spentCents,
      spentText: formatYuan(spentCents),
      remainingCents,
      remainingText: remainingCents === null ? null : formatYuan(remainingCents),
      overBudget: remainingCents !== null && remainingCents < 0,
      overByCents: remainingCents !== null && remainingCents < 0 ? -remainingCents : 0,
      categories: [...categories.entries()]
        .map(([category, amountCents]) => ({ category, amountCents, amountText: formatYuan(amountCents) }))
        .sort((a, b) => b.amountCents - a.amountCents),
      budgetNote: budget?.note || '',
    }
  }

  #inventoryView(item, state, today) {
    const daysLeft = item.expiresAt ? daysBetween(today, item.expiresAt) : null
    const expired = daysLeft !== null && daysLeft < 0
    const expiring = daysLeft !== null && daysLeft >= 0 && daysLeft <= state.settings.expiryWarnDays
    const lowStock = item.minQuantity > 0 && item.quantity <= item.minQuantity
    return {
      ...item,
      daysLeft,
      expired,
      expiring,
      lowStock,
      outOfStock: item.quantity <= 0,
    }
  }

  #priceView(state, snapshot, date) {
    const ageHours = Math.max(0, (date.getTime() - Date.parse(snapshot.capturedAt)) / 3_600_000)
    const maxAgeHours =
      state.settings.referenceMaxAgeHours[snapshot.platform] ?? state.settings.referenceMaxAgeHours.default
    return {
      ...snapshot,
      priceMinText: formatYuan(snapshot.priceMinCents),
      priceMaxText: formatYuan(snapshot.priceMaxCents),
      actualPriceText: snapshot.actualPriceCents === null ? null : formatYuan(snapshot.actualPriceCents),
      ageHours: Math.round(ageHours * 10) / 10,
      maxAgeHours,
      stale: ageHours > maxAgeHours,
      actualOutsideRange:
        snapshot.actualPriceCents !== null &&
        (snapshot.actualPriceCents < snapshot.priceMinCents || snapshot.actualPriceCents > snapshot.priceMaxCents),
    }
  }

  #reminderData(state, date, today) {
    const inventory = state.inventory
      .filter((item) => item.quantity > 0)
      .map((item) => this.#inventoryView(item, state, today))
    return {
      expired: inventory.filter((item) => item.expired),
      expiring: inventory.filter((item) => item.expiring),
      lowStock: inventory.filter((item) => item.lowStock),
      stalePrices: state.priceSnapshots
        .map((item) => this.#priceView(state, item, date))
        .filter((item) => item.stale),
    }
  }

  #addInventory(state, input, date) {
    const today = this.#today(state, date)
    const name = requireText(input.name, '食材名称')
    const unit = requireText(input.unit, '单位', { max: 20 })
    const quantity = finiteNumber(input.quantity, '数量', { min: 0, exclusiveMin: true, max: 1_000_000 })
    const minQuantity =
      input.minQuantity === undefined
        ? undefined
        : finiteNumber(input.minQuantity, '低库存阈值', { min: 0, max: 1_000_000 })
    const expiresAt = input.expiresAt ? requireDate(input.expiresAt, '到期日') : null
    const location = optionalText(input.location, '存放位置', { max: 40 }) || '冰箱'
    const note = optionalText(input.note, '备注', { max: 300 })
    let item = state.inventory.find(
      (candidate) =>
        norm(candidate.name) === norm(name) &&
        norm(candidate.unit) === norm(unit) &&
        candidate.expiresAt === expiresAt &&
        norm(candidate.location) === norm(location),
    )
    if (item) {
      item.quantity = roundQuantity(item.quantity + quantity)
      if (minQuantity !== undefined) item.minQuantity = minQuantity
      if (note) item.note = note
      item.updatedAt = date.toISOString()
    } else {
      item = {
        id: id('inv'),
        name,
        quantity: roundQuantity(quantity),
        unit,
        expiresAt,
        minQuantity: minQuantity ?? 0,
        location,
        note,
        source: 'manual',
        createdAt: date.toISOString(),
        updatedAt: date.toISOString(),
      }
      state.inventory.push(item)
    }
    return this.#inventoryView(item, state, today)
  }

  #latestPrice(state, itemName) {
    return (
      state.priceSnapshots
        .filter((item) => norm(item.itemName) === norm(itemName))
        .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))[0] || null
    )
  }

  #recommend(state, today, date, { limit = 3, maxMissing = Infinity } = {}) {
    const activeInventory = state.inventory.filter(
      (item) => item.quantity > 0 && (!item.expiresAt || item.expiresAt >= today),
    )
    const results = this.#allRecipes(state)
      .filter((recipe) => recipe.recommendable !== false && Array.isArray(recipe.ingredients) && recipe.ingredients.length > 0)
      .map((recipe) => {
        const missing = []
        const optionalMissing = []
        const usesExpiring = []
        let matchedRequired = 0
        for (const ingredient of recipe.ingredients) {
          const looseAmount = ['适量', '少许', '少量', '若干'].includes(ingredient.unit) || ['qualitative', 'unparsed'].includes(ingredient.amountKind)
          let lots
          let available
          let enough
          if (looseAmount) {
            // Built-in recipes sometimes say "适量/1小把"; any positive matching stock is enough,
            // and the exact raw text remains visible in the recipe rather than being invented.
            lots = activeInventory.filter((item) => item.quantity > 0 && ingredientNameMatches(item.name, ingredient.name))
            enough = lots.length > 0
            available = enough ? 1 : 0
          } else {
            lots = activeInventory.filter(
              (item) =>
                ingredientNameMatches(item.name, ingredient.name) &&
                convertQuantity(1, item.unit, ingredient.unit) !== null,
            )
            available = roundQuantity(
              lots.reduce((total, item) => total + convertQuantity(item.quantity, item.unit, ingredient.unit), 0),
            )
            enough = available + 1e-9 >= ingredient.quantity
          }
          if (enough) {
            if (!ingredient.optional) matchedRequired += 1
            if (lots.some((item) => item.expiresAt && daysBetween(today, item.expiresAt) <= state.settings.expiryWarnDays)) {
              usesExpiring.push(ingredient.name)
            }
            continue
          }
          const latest = this.#latestPrice(state, ingredient.name)
          const entry = {
            name: ingredient.name,
            quantity: ingredient.quantity,
            unit: ingredient.unit,
            availableQuantity: available,
            shortQuantity: roundQuantity(Math.max(0, ingredient.quantity - available)),
            optional: Boolean(ingredient.optional),
            referencePrice: latest ? this.#priceView(state, latest, date) : null,
          }
          if (ingredient.optional) optionalMissing.push(entry)
          else missing.push(entry)
        }
        const requiredTotal = recipe.ingredients.filter((item) => !item.optional).length
        return {
          id: recipe.id,
          title: recipe.title,
          source: recipe.source,
          canCook: missing.length === 0,
          matchedRequired,
          requiredTotal,
          missingCount: missing.length,
          missing,
          optionalMissing,
          usesExpiring: [...new Set(usesExpiring)],
          note: recipe.note || '',
        }
      })
      .filter((recipe) => recipe.missingCount <= maxMissing)
      .sort(
        (a, b) =>
          a.missingCount - b.missingCount ||
          b.usesExpiring.length - a.usesExpiring.length ||
          b.matchedRequired - a.matchedRequired ||
          a.title.localeCompare(b.title, 'zh-CN'),
      )
    return results.slice(0, limit)
  }

  overview() {
    const state = this.store.load()
    const date = this.#nowDate()
    const today = this.#today(state, date)
    const profile = this.profileStore.load()
    const stockEnabled = inventoryEnabled(profile.mode)
    const month = today.slice(0, 7)
    const budget = this.#budgetStatus(state, month)
    const workEnabled = workUsageEnabled(profile.mode)
    const workReview = workEnabled ? this.#workReview(profile, state, today) : { available: false, reason: '当前为居家模式，未启用工作用量计划。', plan: null }
    const mixedSummary = this.#mixedSummary(profile, budget, workReview)
    const reminders = this.#reminderData(state, date, today)
    const recipes = this.#recommend(state, today, date, { limit: 3 })
    const openShopping = state.shoppingList.filter((item) => item.status === 'open')
    const activeInventory = state.inventory.filter((item) => item.quantity > 0)
    const budgetLine = budget.budgetSet
      ? `本月预算 ${budget.totalText}，已花 ${budget.spentText}，${budget.overBudget ? `超支 ${formatYuan(budget.overByCents)}` : `剩余 ${budget.remainingText}`}`
      : `本月已花 ${budget.spentText}，尚未设置预算`
    const recipeLine = recipes.length
      ? recipes.map((recipe) => `${recipe.title}${recipe.canCook ? '（可做）' : `（缺 ${recipe.missingCount} 样）`}`).join('、')
      : '还没有菜谱'
    const lines = [
      budgetLine,
      ...(stockEnabled ? [`冰箱 ${activeInventory.length} 项有库存；${reminders.expired.length + reminders.expiring.length} 项过期/临期；${reminders.lowStock.length} 项低库存`] : ['工作模式：不启用冰箱库存']),
      `待买 ${openShopping.length} 项：${['morning', 'night', 'any'].map((slot) => `${SLOT_LABEL[slot]} ${openShopping.filter((item) => item.slot === slot).length}`).join('，')}`,
      `推荐：${recipeLine}`,
      ...(mixedSummary ? [`混合模式：${mixedSummary.text}`] : []),
    ]
    return this.#response('overview', lines.join('；'), {
      today,
      budget,
      workReview,
      mixedSummary,
      inventory: stockEnabled ? { activeCount: activeInventory.length, expired: reminders.expired, expiring: reminders.expiring, lowStock: reminders.lowStock } : { enabled: false, activeCount: 0, expired: [], expiring: [], lowStock: [] },
      shopping: openShopping.length,
      recipes,
      stalePriceCount: reminders.stalePrices.length,
    })
  }

  budgetSet(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const month = payload.month ? requireMonth(payload.month) : this.#today(state, date).slice(0, 7)
    const totalCents = parseYuanToCents(payload.totalYuan, '月总预算', { allowZero: true })
    const note = optionalText(payload.note, '预算备注', { max: 300 })
    state.budgets[month] = { totalCents, note, updatedAt: date.toISOString() }
    this.#save(state, date)
    const budget = this.#budgetStatus(state, month)
    return this.#response('budget_set', `${month} 月预算设为 ${formatYuan(totalCents)}；当前已花 ${budget.spentText}`, { budget })
  }

  budgetStatus(payload) {
    const state = this.store.load()
    const month = payload.month ? requireMonth(payload.month) : this.#today(state, this.#nowDate()).slice(0, 7)
    const budget = this.#budgetStatus(state, month)
    const summary = budget.budgetSet
      ? `${month}：预算 ${budget.totalText}，已花 ${budget.spentText}，${budget.overBudget ? `超支 ${formatYuan(budget.overByCents)}` : `剩余 ${budget.remainingText}`}`
      : `${month}：已花 ${budget.spentText}，未设置预算`
    return this.#response('budget_status', summary, { budget })
  }

  addTransaction(kind, payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const today = this.#today(state, date)
    const bookingDate = payload.date ? requireDate(payload.date, '记账日期') : today
    const amountCents = parseYuanToCents(payload.amountYuan, kind === 'refund' ? '退款金额' : '支出金额')
    const category = optionalText(payload.category, '分类', { max: 30 }) || '未分类'
    const note = optionalText(payload.note, '备注', { max: 500 })
    const transaction = {
      id: id('tx'),
      type: kind,
      date: bookingDate,
      amountCents,
      category,
      note,
      source: 'manual',
      createdAt: date.toISOString(),
    }
    state.transactions.push(transaction)
    this.#save(state, date)
    const month = bookingDate.slice(0, 7)
    const budget = this.#budgetStatus(state, month)
    const budgetSuffix = budget.budgetSet
      ? budget.overBudget
        ? `${month} 超支 ${formatYuan(budget.overByCents)}`
        : `${month} 剩余 ${budget.remainingText}`
      : `${month} 已花 ${budget.spentText}`
    const summary = `${kind === 'refund' ? '退款' : '支出'} ${formatYuan(amountCents)}（${category}）记入 ${bookingDate}；${budgetSuffix}`
    return this.#response(kind === 'refund' ? 'refund_add' : 'expense_add', summary, { transaction, budget })
  }

  inventoryAdd(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const item = this.#addInventory(state, payload, date)
    this.#save(state, date)
    return this.#response(
      'inventory_add',
      `入库：${item.name} ${item.quantity}${item.unit}${item.expiresAt ? `，到期 ${item.expiresAt}` : ''}${item.lowStock ? '（已达低库存阈值）' : ''}`,
      { item },
    )
  }

  inventoryConsume(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const name = requireText(payload.name, '食材名称')
    const quantity = finiteNumber(payload.quantity, '消耗数量', { min: 0, exclusiveMin: true, max: 1_000_000 })
    const unit = payload.unit ? requireText(payload.unit, '单位', { max: 20 }) : null
    const { consumedFrom, available } = this.#applyInventoryConsumption(state, { name, quantity, unit }, date)
    this.#save(state, date)
    const displayUnit = unit || consumedFrom[0]?.unit || ''
    return this.#response(
      'inventory_consume',
      `已消耗 ${name} ${quantity}${displayUnit}（${consumedFrom.length} 个批次，优先用到期早的）`,
      { consumedFrom, remainingQuantity: roundQuantity(available - quantity) },
    )
  }

  #applyInventoryConsumption(state, { name, quantity, unit }, date) {
    const lots = state.inventory
      .filter(
        (item) =>
          item.quantity > 0 &&
          norm(item.name) === norm(name) &&
          (!unit || norm(item.unit) === norm(unit)),
      )
      .sort((a, b) => compareNullableDate(a.expiresAt, b.expiresAt))
    const available = roundQuantity(lots.reduce((total, item) => total + item.quantity, 0))
    if (available + 1e-9 < quantity) {
      throw new StewardError('INSUFFICIENT_STOCK', `${name} 当前库存只有 ${available}${unit || (lots[0]?.unit ?? '')}，不能消耗 ${quantity}`)
    }
    let remaining = quantity
    const consumedFrom = []
    for (const lot of lots) {
      if (remaining <= 1e-9) break
      const take = Math.min(lot.quantity, remaining)
      lot.quantity = roundQuantity(lot.quantity - take)
      lot.updatedAt = date.toISOString()
      remaining = roundQuantity(remaining - take)
      consumedFrom.push({ id: lot.id, name: lot.name, quantity: take, unit: lot.unit, expiresAt: lot.expiresAt })
    }
    return { consumedFrom, available }
  }

  inventoryRemove(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const index = state.inventory.findIndex((item) => item.id === payload.id)
    if (index < 0) throw new StewardError('NOT_FOUND', `找不到库存记录：${payload.id}`)
    const [removed] = state.inventory.splice(index, 1)
    this.#save(state, date)
    return this.#response('inventory_remove', `已删除库存记录：${removed.name} ${removed.quantity}${removed.unit}`, { removed })
  }

  inventoryList(payload) {
    if (this.profileStore.load().mode === 'work') {
      return this.#response('inventory_list', '当前是工作模式，不启用冰箱库存', { items: [], enabled: false })
    }
    const state = this.store.load()
    const date = this.#nowDate()
    const today = this.#today(state, date)
    const includeZero = payload.includeZero === true
    const items = state.inventory
      .filter((item) => includeZero || item.quantity > 0)
      .map((item) => this.#inventoryView(item, state, today))
      .sort((a, b) => compareNullableDate(a.expiresAt, b.expiresAt) || a.name.localeCompare(b.name, 'zh-CN'))
    const summary = items.length
      ? `库存 ${items.length} 条：${items.slice(0, 8).map((item) => `${item.name} ${item.quantity}${item.unit}${item.expiresAt ? `（${item.expiresAt}）` : ''}`).join('、')}${items.length > 8 ? ' 等' : ''}`
      : '当前没有库存记录'
    return this.#response('inventory_list', summary, { items })
  }

  reminders() {
    if (this.profileStore.load().mode === 'work') {
      return this.#response('reminders', '当前是工作模式，不启用冰箱库存提醒', { expired: [], expiring: [], lowStock: [], stalePrices: [] })
    }
    const state = this.store.load()
    const date = this.#nowDate()
    const today = this.#today(state, date)
    const data = this.#reminderData(state, date, today)
    const lines = []
    if (data.expired.length) lines.push(`已过期：${data.expired.map((item) => `${item.name}（${item.expiresAt}）`).join('、')}`)
    if (data.expiring.length) {
      lines.push(`即将到期：${data.expiring.map((item) => `${item.name}（${item.daysLeft === 0 ? '今天到期' : `还有 ${item.daysLeft} 天`}）`).join('、')}`)
    }
    if (data.lowStock.length) lines.push(`低库存：${data.lowStock.map((item) => `${item.name} 剩 ${item.quantity}${item.unit}`).join('、')}`)
    if (data.stalePrices.length) lines.push(`参考价已过期：${data.stalePrices.length} 条，仅作历史参考`)
    return this.#response('reminders', lines.length ? lines.join('；') : '暂无到期、低库存或过期参考价提醒', data)
  }

  priceAdd(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const itemName = requireText(payload.itemName, '商品名')
    const platform = payload.platform === undefined ? '其他' : requireText(payload.platform, '平台', { max: 20 })
    if (!ALLOWED_PLATFORMS.has(platform)) {
      throw new StewardError('INVALID_PLATFORM', `平台只支持：${[...ALLOWED_PLATFORMS].join('、')}`)
    }
    const source = payload.source === undefined ? 'manual' : String(payload.source)
    if (source !== 'manual') throw new StewardError('INVALID_SOURCE', '首版只接受 source=manual 的手动记录，不自动抓取')
    const addressTag = payload.addressTag
      ? requireText(payload.addressTag, '地址标签', { max: 20 })
      : requireText(state.settings.defaultAddressTag, '地址标签', { max: 20 })
    const slot = payload.slot === undefined ? 'any' : String(payload.slot)
    if (!ALLOWED_SLOTS.has(slot)) throw new StewardError('INVALID_SLOT', 'slot 只能是 morning、night 或 any')
    const priceMinCents = parseYuanToCents(payload.priceMinYuan, '参考价下限')
    const priceMaxCents =
      payload.priceMaxYuan === undefined || payload.priceMaxYuan === null || payload.priceMaxYuan === ''
        ? priceMinCents
        : parseYuanToCents(payload.priceMaxYuan, '参考价上限')
    if (priceMaxCents < priceMinCents) throw new StewardError('INVALID_RANGE', '参考价上限不能低于下限')
    const actualPriceCents =
      payload.actualPriceYuan === undefined || payload.actualPriceYuan === null || payload.actualPriceYuan === ''
        ? null
        : parseYuanToCents(payload.actualPriceYuan, '实际支付价')
    const capturedAt = parseCapturedAt(payload.capturedAt, date)
    const spec = optionalText(payload.spec, '规格', { max: 80 })
    const note = optionalText(payload.note, '备注', { max: 300 })
    const snapshot = {
      id: id('price'),
      itemName,
      platform,
      addressTag,
      slot,
      capturedAt,
      source: 'manual',
      priceMinCents,
      priceMaxCents,
      actualPriceCents,
      actualRecordedAt: actualPriceCents === null ? null : date.toISOString(),
      spec,
      note,
    }
    state.priceSnapshots.push(snapshot)
    this.#save(state, date)
    const view = this.#priceView(state, snapshot, date)
    return this.#response(
      'price_add',
      `已记录 ${itemName}（${platform}·${addressTag}·${SLOT_LABEL[slot]}）参考价 ${view.priceMinText}${view.priceMaxCents === view.priceMinCents ? '' : `–${view.priceMaxText}`}${view.stale ? '；该记录已超过保鲜时限，仅作历史参考' : ''}`,
      { snapshot: view },
    )
  }

  priceList(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const itemName = payload.itemName ? requireText(payload.itemName, '商品名') : null
    const platform = payload.platform ? requireText(payload.platform, '平台', { max: 20 }) : null
    let entries = state.priceSnapshots
    if (itemName) entries = entries.filter((item) => norm(item.itemName) === norm(itemName))
    if (platform) entries = entries.filter((item) => item.platform === platform)
    let items = entries
      .map((item) => this.#priceView(state, item, date))
      .sort(
        (a, b) =>
          b.capturedAt.localeCompare(a.capturedAt) ||
          Number(a.stale) - Number(b.stale) ||
          a.platform.localeCompare(b.platform, 'zh-CN'),
      )
    if (payload.includeStale === false) items = items.filter((item) => !item.stale)
    const staleCount = items.filter((item) => item.stale).length
    const summary = items.length
      ? `参考价 ${items.length} 条${staleCount ? `（其中 ${staleCount} 条已过期，仅作历史参考）` : ''}；最近：${items[0].itemName} ${items[0].priceMinText}${items[0].priceMaxCents === items[0].priceMinCents ? '' : `–${items[0].priceMaxText}`} @ ${items[0].platform}`
      : '没有匹配的参考价记录'
    return this.#response('price_list', summary, { items, staleCount })
  }

  priceBackfill(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const snapshot = state.priceSnapshots.find((item) => item.id === payload.id)
    if (!snapshot) throw new StewardError('NOT_FOUND', `找不到参考价记录：${payload.id}`)
    snapshot.actualPriceCents = parseYuanToCents(payload.actualPriceYuan, '实际支付价')
    snapshot.actualRecordedAt = date.toISOString()
    this.#save(state, date)
    const view = this.#priceView(state, snapshot, date)
    return this.#response(
      'price_backfill',
      `已回填 ${snapshot.itemName} 实际支付价 ${view.actualPriceText}${view.actualOutsideRange ? '（超出原参考区间）' : ''}`,
      { snapshot: view },
    )
  }

  recipeAdd(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const title = requireText(payload.title, '菜名', { max: 80 })
    if (this.#allRecipes(state).some((item) => norm(item.title) === norm(title))) {
      throw new StewardError('DUPLICATE_RECIPE', `菜谱《${title}》已存在；如需重录可先 recipe_remove`)
    }
    if (!Array.isArray(payload.ingredients) || payload.ingredients.length === 0) {
      throw new StewardError('INVALID_INGREDIENTS', 'ingredients 至少需要一项食材')
    }
    const ingredients = payload.ingredients.map((raw, index) => {
      const item = assertPlainObject(raw, `ingredients[${index}]`)
      return {
        name: requireText(item.name, `第 ${index + 1} 项食材名称`),
        quantity: finiteNumber(item.quantity, `第 ${index + 1} 项食材数量`, { min: 0, exclusiveMin: true, max: 1_000_000 }),
        unit: requireText(item.unit, `第 ${index + 1} 项食材单位`, { max: 20 }),
        optional: item.optional === true,
      }
    })
    const rawSteps = payload.steps
    const steps = Array.isArray(rawSteps)
      ? rawSteps.map((step, index) => requireText(step, `第 ${index + 1} 步`, { max: 500 }))
      : typeof rawSteps === 'string'
        ? rawSteps.split(/\r?\n/).map((step) => step.trim()).filter(Boolean)
        : []
    const source = optionalText(payload.source, '菜谱来源', { max: 40 }) || '家常菜谱'
    const note = optionalText(payload.note, '备注', { max: 500 })
    const recipe = {
      id: id('recipe'),
      title,
      source,
      ingredients,
      steps,
      note,
      createdAt: date.toISOString(),
    }
    state.recipes.push(recipe)
    this.#save(state, date)
    return this.#response('recipe_add', `已保存菜谱《${title}》（来源：${source}，${ingredients.length} 项食材）`, { recipe })
  }

  recipeList(payload = {}, actionName = 'recipe_list') {
    const state = this.store.load()
    const all = this.#allRecipes(state)
    const personalCount = state.recipes.length
    const builtInCount = this.builtInRecipes.length
    const source = payload.source === undefined ? 'all' : String(payload.source)
    if (!['all', 'personal', 'builtin'].includes(source)) {
      throw new StewardError('INVALID_SOURCE', 'source 只能是 all、personal 或 builtin')
    }
    const query = optionalText(payload.query, '搜索词', { max: 100 })
    const category = optionalText(payload.category, '菜谱分类', { max: 40 })
    const needle = query ? norm(query) : ''
    const filtered = all.filter((recipe) => {
      if (source === 'personal' && recipe.builtIn) return false
      if (source === 'builtin' && !recipe.builtIn) return false
      if (category && norm(recipe.category || '') !== norm(category)) return false
      if (!needle) return true
      const haystack = [recipe.title, recipe.source, recipe.category || '', recipe.intro || '', ...(recipe.ingredients || []).map((item) => item.name)]
      return haystack.some((value) => norm(value).includes(needle))
    })
    const offset = payload.offset === undefined ? 0 : Math.floor(finiteNumber(payload.offset, 'offset', { min: 0, max: 1_000_000 }))
    const limit = payload.limit === undefined ? filtered.length : Math.floor(finiteNumber(payload.limit, 'limit', { min: 1, max: 1000 }))
    const visible = filtered.slice(offset, offset + limit)
    const titlePreview = visible
      .slice(0, 20)
      .map((item) => item.title)
      .join('、')
    let summary
    if (!all.length) summary = '还没有菜谱'
    else if (filtered.length === 0) summary = query || category || source !== 'all' ? '没有符合筛选条件的菜谱' : '还没有菜谱'
    else if (query || category || source !== 'all' || payload.limit !== undefined || payload.offset !== undefined) {
      summary = `找到 ${filtered.length} 道菜谱，显示 ${visible.length} 道${titlePreview ? `：${titlePreview}${visible.length > 20 ? ' 等' : ''}` : ''}`
    } else {
      const personalPreview = state.recipes.length ? `；个人菜谱：${state.recipes.map((item) => item.title).join('、')}` : ''
      summary = `共 ${all.length} 道菜谱（个人 ${personalCount} 道，内置 HowToCook ${builtInCount} 道）${personalPreview}`
    }
    return this.#response(actionName, summary, {
      recipes: visible,
      total: filtered.length,
      offset,
      limit,
      personalCount,
      builtInCount,
      categories: [...new Set(all.map((item) => item.category).filter(Boolean))],
    })
  }

  recipeSearch(payload = {}) {
    return this.recipeList(payload, 'recipe_search')
  }

  recipeRemove(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const index = state.recipes.findIndex((item) => item.id === payload.id)
    if (index < 0) {
      if (this.builtInRecipes.some((item) => item.id === payload.id)) {
        throw new StewardError('BUILT_IN_RECIPE', 'HowToCook 内置菜谱随插件发布，不能从个人菜谱中删除；如需隐藏可在筛选时排除内置来源')
      }
      throw new StewardError('NOT_FOUND', `找不到菜谱：${payload.id}`)
    }
    const [removed] = state.recipes.splice(index, 1)
    this.#save(state, date)
    return this.#response('recipe_remove', `已删除菜谱《${removed.title}》`, { removed })
  }

  recipeSuggest(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const today = this.#today(state, date)
    const limit = payload.limit === undefined ? 3 : finiteNumber(payload.limit, 'limit', { min: 1, max: 10 })
    const maxMissing =
      payload.maxMissing === undefined ? Infinity : finiteNumber(payload.maxMissing, 'maxMissing', { min: 0, max: 99 })
    const recipes = this.#recommend(state, today, date, { limit: Math.floor(limit), maxMissing })
    let summary
    if (!this.#allRecipes(state).length) summary = '还没有菜谱，请先添加菜谱'
    else if (!recipes.length) summary = `没有缺少不超过 ${maxMissing} 样食材的菜谱`
    else {
      summary = recipes
        .map((recipe) => {
          if (recipe.canCook) return `${recipe.title}（现有食材可做${recipe.optionalMissing.length ? `，可选缺 ${recipe.optionalMissing.length} 样` : ''}）`
          return `${recipe.title}（缺：${recipe.missing.map((item) => `${item.name} ${item.shortQuantity}${item.unit}`).join('、')}）`
        })
        .join('；')
    }
    return this.#response('recipe_suggest', summary, {
      today,
      recipes,
      personalCount: state.recipes.length,
      builtInCount: this.builtInRecipes.length,
      note: '仅按本地未过期库存与已录入/内置菜谱匹配，不代表叮咚/京东有货；内置文字菜谱来自 HowToCook（Unlicense）。',
    })
  }

  shoppingAdd(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const name = requireText(payload.name, '待买商品')
    const quantity = payload.quantity === undefined ? 1 : finiteNumber(payload.quantity, '数量', { min: 0, exclusiveMin: true, max: 1_000_000 })
    const unit = payload.unit === undefined ? '份' : requireText(payload.unit, '单位', { max: 20 })
    const slot = payload.slot === undefined ? 'any' : String(payload.slot)
    if (!ALLOWED_SLOTS.has(slot)) throw new StewardError('INVALID_SLOT', 'slot 只能是 morning、night 或 any')
    const note = optionalText(payload.note, '备注', { max: 300 })
    let item = state.shoppingList.find(
      (candidate) =>
        candidate.status === 'open' &&
        norm(candidate.name) === norm(name) &&
        norm(candidate.unit) === norm(unit) &&
        candidate.slot === slot,
    )
    if (item) {
      item.quantity = roundQuantity(item.quantity + quantity)
      if (note) item.note = note
      item.updatedAt = date.toISOString()
    } else {
      item = {
        id: id('shop'),
        name,
        quantity: roundQuantity(quantity),
        unit,
        slot,
        status: 'open',
        note,
        actualPriceCents: null,
        purchasedAt: null,
        createdAt: date.toISOString(),
        updatedAt: date.toISOString(),
      }
      state.shoppingList.push(item)
    }
    this.#save(state, date)
    return this.#response(
      'shopping_add',
      `加入待买：${item.name} ${item.quantity}${item.unit}（${SLOT_LABEL[slot]}）`,
      { item: this.#shoppingView(state, item, date) },
    )
  }

  #shoppingView(state, item, date) {
    const latest = this.#latestPrice(state, item.name)
    return { ...item, referencePrice: latest ? this.#priceView(state, latest, date) : null }
  }

  shoppingList(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const status = payload.status === undefined ? 'open' : String(payload.status)
    if (!['open', 'bought', 'dropped', 'all'].includes(status)) {
      throw new StewardError('INVALID_STATUS', 'status 只能是 open、bought、dropped 或 all')
    }
    const items = state.shoppingList
      .filter((item) => status === 'all' || item.status === status)
      .map((item) => this.#shoppingView(state, item, date))
    const groups = { morning: [], night: [], any: [] }
    for (const item of items.filter((entry) => entry.status === 'open')) groups[item.slot].push(item)
    const open = items.filter((entry) => entry.status === 'open')
    const summary = open.length
      ? `待买 ${open.length} 项：${['morning', 'night', 'any'].map((slot) => `${SLOT_LABEL[slot]} ${groups[slot].length}`).join('，')}`
      : `没有 ${status === 'open' ? '待买' : status} 状态的采购项`
    return this.#response('shopping_list', summary, { status, items, groups })
  }

  shoppingSetStatus(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const status = String(payload.status || '')
    if (!ALLOWED_SHOPPING_STATUS.has(status)) {
      throw new StewardError('INVALID_STATUS', 'status 只能是 open、bought 或 dropped')
    }
    const index = state.shoppingList.findIndex((item) => item.id === payload.id)
    if (index < 0) throw new StewardError('NOT_FOUND', `找不到采购项：${payload.id}`)
    const item = state.shoppingList[index]
    if (status === 'bought' && item.status === 'bought') {
      throw new StewardError('ALREADY_BOUGHT', '该项已标记买到，避免重复回填库存或金额')
    }
    if (status === 'open') {
      item.status = 'open'
      item.actualPriceCents = null
      item.purchasedAt = null
      item.updatedAt = date.toISOString()
      this.#save(state, date)
      return this.#response('shopping_set_status', `已把 ${item.name} 恢复为待买`, { item: this.#shoppingView(state, item, date) })
    }
    if (status === 'dropped') {
      item.status = 'dropped'
      item.updatedAt = date.toISOString()
      this.#save(state, date)
      return this.#response('shopping_set_status', `已放弃购买 ${item.name}`, { item: this.#shoppingView(state, item, date) })
    }
    const actualPriceCents =
      payload.actualPriceYuan === undefined || payload.actualPriceYuan === null || payload.actualPriceYuan === ''
        ? null
        : parseYuanToCents(payload.actualPriceYuan, '实际支付价')
    item.status = 'bought'
    item.actualPriceCents = actualPriceCents
    item.purchasedAt = date.toISOString()
    item.updatedAt = date.toISOString()
    let addedInventory = null
    if (payload.addToInventory === true) {
      addedInventory = this.#addInventory(
        state,
        {
          name: payload.inventoryName || item.name,
          quantity: item.quantity,
          unit: payload.inventoryUnit || item.unit,
          expiresAt: payload.expiresAt,
          minQuantity: payload.minQuantity,
          location: payload.location,
          note: payload.note,
        },
        date,
      )
    }
    this.#save(state, date)
    const extra = addedInventory ? `，并入库 ${addedInventory.quantity}${addedInventory.unit}` : ''
    return this.#response(
      'shopping_set_status',
      `已买到 ${item.name}${actualPriceCents === null ? '' : `，实付 ${formatYuan(actualPriceCents)}`}${extra}`,
      { item: this.#shoppingView(state, item, date), addedInventory },
    )
  }

  #dayBefore(date) {
    const d = new Date(`${date}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() - 1)
    return d.toISOString().slice(0, 10)
  }

  #checkinItems(raw, label) {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > 50) throw new StewardError('INVALID_CHECKIN_ITEMS', `${label}需要 1–50 项食材`)
    return raw.map((entry, index) => {
      if (!entry || typeof entry !== 'object') throw new StewardError('INVALID_CHECKIN_ITEMS', `${label}第 ${index + 1} 项格式不正确`)
      return {
        name: requireText(entry.name, `${label}第 ${index + 1} 项食材名称`, { max: 80 }),
        quantity: finiteNumber(entry.quantity, `${label}第 ${index + 1} 项数量`, { min: 0, exclusiveMin: true, max: 1_000_000 }),
        unit: requireText(entry.unit, `${label}第 ${index + 1} 项单位`, { max: 20 }),
      }
    })
  }

  #checkinData(state, today, available) {
    const settings = this.profileStore.load().checkinSettings
    if (!available) return { available: false, settings, yesterday: null, pending: null, records: [] }
    const yesterday = this.#dayBefore(today)
    const records = state.checkins.filter((entry) => entry.date <= yesterday).sort((a, b) => b.date.localeCompare(a.date))
    const current = records.find((entry) => entry.date === yesterday)
    const pending = !current || current.status === 'planned'
      ? { date: yesterday, status: 'pending', planned: current?.planned || [], recordId: current?.id || null }
      : null
    return { available: true, settings, yesterday, pending, records }
  }

  checkinList() {
    const state = this.store.load()
    const date = this.#nowDate()
    const today = this.#today(state, date)
    const data = this.#checkinData(state, today, inventoryEnabled(this.profileStore.load().mode))
    if (!data.available) return this.#response('checkin_list', '当前是工作模式，不启用食物消耗打卡。', data)
    const statusText = data.pending ? `昨日 ${data.pending.date} 尚待确认` : `昨日 ${data.yesterday} 已处理`
    return this.#response('checkin_list', `${statusText}；提醒${data.settings.enabled ? `已开启 ${data.settings.time}` : '已关闭'}`, data)
  }

  checkinPlanSet(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const target = requireDate(payload.date, '餐次日期')
    const items = this.#checkinItems(payload.items ?? payload.planned, '计划食材')
    const existing = state.checkins.find((entry) => entry.date === target)
    if (existing?.status === 'confirmed') throw new StewardError('ALREADY_CONFIRMED', `${target} 已确认消耗，不再改写当时的计划。`)
    const nowIso = date.toISOString()
    const record = {
      id: existing?.id || id('chk'),
      date: target,
      status: 'planned',
      planned: items,
      consumed: [],
      note: optionalText(payload.note, '备注', { max: 300 }),
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    }
    if (existing) Object.assign(existing, record)
    else state.checkins.push(record)
    this.#save(state, date)
    return this.#response('checkin_plan_set', `已记录 ${target} 的计划食材 ${items.length} 项；尚不扣库存，等实际消耗确认。`, { record })
  }

  checkinConfirm(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const today = this.#today(state, date)
    const target = requireDate(payload.date, '餐次日期')
    if (target > today) throw new StewardError('INVALID_CHECKIN_DATE', '不能确认未来日期的实际消耗')
    const existing = state.checkins.find((entry) => entry.date === target)
    if (existing?.status === 'confirmed') throw new StewardError('ALREADY_CONFIRMED', `${target} 的消耗已经确认过，不会重复扣库存。`)
    const items = this.#checkinItems(payload.consumed ?? payload.items ?? existing?.planned, '实际消耗')
    const draft = structuredClone(state)
    const deductions = []
    for (const item of items) {
      const consumed = this.#applyInventoryConsumption(draft, item, date)
      deductions.push({ name: item.name, quantity: item.quantity, unit: item.unit, consumedFrom: consumed.consumedFrom })
    }
    const nowIso = date.toISOString()
    const record = {
      id: existing?.id || id('chk'),
      date: target,
      status: 'confirmed',
      planned: existing?.planned || [],
      consumed: items,
      deductions,
      note: optionalText(payload.note, '备注', { max: 300 }),
      source: 'user-confirmed',
      confirmedAt: nowIso,
      updatedAt: nowIso,
    }
    const index = draft.checkins.findIndex((entry) => entry.date === target)
    if (index >= 0) draft.checkins[index] = { ...draft.checkins[index], ...record }
    else draft.checkins.push(record)
    this.#save(draft, date)
    const names = items.map((item) => `${item.name} ${item.quantity}${item.unit}`).join('、')
    return this.#response('checkin_confirm', `已确认 ${target} 实际消耗并扣减库存：${names}（同一天重复确认不会再扣）。`, { record: draft.checkins.find((entry) => entry.date === target), yesterday: target === this.#dayBefore(today) })
  }

  checkinSkip(payload) {
    const state = this.store.load()
    const date = this.#nowDate()
    const target = requireDate(payload.date, '餐次日期')
    const existing = state.checkins.find((entry) => entry.date === target)
    if (existing?.status === 'confirmed') throw new StewardError('ALREADY_CONFIRMED', `${target} 已确认，不能再改成跳过。`)
    const nowIso = date.toISOString()
    const record = {
      id: existing?.id || id('chk'),
      date: target,
      status: 'skipped',
      planned: existing?.planned || [],
      consumed: [],
      reason: optionalText(payload.reason, '原因', { max: 300 }),
      skippedAt: nowIso,
      updatedAt: nowIso,
    }
    if (existing) Object.assign(existing, record)
    else state.checkins.push(record)
    this.#save(state, date)
    return this.#response('checkin_skip', `已跳过 ${target} 的消耗确认，不扣库存${record.reason ? `；备注：${record.reason}` : ''}。`, { record })
  }

  #usageRecords(state) {
    const snapshot = loadUsageSnapshot(this.usageFile)
    const known = new Set(state.workUsage.map((entry) => entry.externalId).filter(Boolean))
    const legacy = snapshot.records
      .filter((entry) => entry && typeof entry === 'object' && (!entry.externalId || !known.has(entry.externalId)))
      .map((entry, index) => ({ ...entry, id: entry.id || `snap_${index + 1}`, source: 'local-snapshot', externalId: entry.externalId || null }))
    const dshActivity = this.dshUsageFile ? loadDshUsageActivity(this.dshUsageFile) : { available: false, days: [] }
    const automatic = dshUsageToRecords(dshActivity).filter((entry) => !known.has(entry.externalId)).map((entry, index) => ({ ...entry, id: `dsh_${entry.unit}_${entry.date}_${index}` }))
    return {
      records: [...state.workUsage, ...legacy, ...automatic],
      snapshot,
      externalCount: legacy.length + automatic.length,
      legacyCount: legacy.length,
      automaticCount: automatic.length,
      dshActivity,
    }
  }

  #workReview(profile, state, today) {
    const { records, snapshot, externalCount, automaticCount } = this.#usageRecords(state)
    const result = reviewWorkUsage(profile.workUsagePlan, records, { today, monthStartDay: profile.monthStartDay })
    if (result.available && automaticCount > 0) result.coverage = 'account-ledger'
    else if (result.available && externalCount > 0) result.coverage = 'local-snapshot'
    if (!result.available && this.usageFile && snapshot.reason && profile.workUsagePlan) result.reason = `${result.reason} ${snapshot.reason}`
    return result
  }

  workUsagePlanSet(payload) {
    const profile = this.profileStore.load()
    const date = this.#nowDate()
    const today = this.#today(this.store.load(), date)
    const nowIso = date.toISOString()
    const history = [...profile.workUsagePlanHistory]
    if (payload.pause === true) {
      if (!profile.workUsagePlan) throw new StewardError('NO_USAGE_PLAN', '当前没有可暂停的工作用量计划。')
      history.push({ ...profile.workUsagePlan, archivedAt: nowIso, archiveReason: 'paused' })
      const updated = this.profileStore.update({ workUsagePlan: null, workUsagePlanHistory: history.slice(-50) })
      return this.#response('work_usage_plan_set', '已暂停当前工作用量计划；历史计划保留，旧额度不会套到以后。', { profile: updated, workReview: { available: false, reason: '当前没有启用中的工作用量计划。', plan: null } })
    }
    const normalized = normalizeWorkUsagePlan(payload.plan && typeof payload.plan === 'object' ? payload.plan : payload)
    if (profile.workUsagePlan) history.push({ ...profile.workUsagePlan, archivedAt: nowIso, archiveReason: 'switched' })
    const plan = { ...normalized, id: id('usage'), createdAt: nowIso, updatedAt: nowIso }
    const updated = this.profileStore.update({ workUsagePlan: plan, workUsagePlanHistory: history.slice(-50) })
    const review = this.#workReview(updated, this.store.load(), today)
    return this.#response('work_usage_plan_set', `已保存工作用量计划：${WORK_PLAN_LABELS[plan.type]}；${review.available ? review.summary : '等待可信用量记录，暂不显示虚构进度'}`, { profile: updated, workReview: review })
  }

  workUsageRecord(payload) {
    const profile = this.profileStore.load()
    const state = this.store.load()
    const date = this.#nowDate()
    const today = this.#today(state, date)
    const target = payload.date === undefined ? today : requireDate(payload.date, '用量日期')
    if (target > today) throw new StewardError('INVALID_USAGE_DATE', '不能记录未来日期的用量')
    const unit = String(payload.unit || (profile.workUsagePlan?.unit ?? 'yuan'))
    if (!['yuan', 'tokens'].includes(unit)) throw new StewardError('INVALID_USAGE_UNIT', '用量单位只能是 yuan（人民币元）或 tokens')
    const rawValue = unit === 'tokens' ? (payload.tokens ?? payload.amount) : (payload.yuan ?? payload.amount)
    const value = finiteNumber(rawValue, unit === 'tokens' ? 'token 用量' : '金额用量', { min: 0, exclusiveMin: true, max: unit === 'tokens' ? 1e12 : 1e7 })
    if (unit === 'tokens' && !Number.isInteger(value)) throw new StewardError('INVALID_USAGE_TOKENS', 'token 用量必须是整数')
    const source = payload.source === 'local-snapshot' ? 'local-snapshot' : 'manual'
    const externalId = optionalText(payload.externalId, '外部记录编号', { max: 120 }) || null
    if (source === 'local-snapshot' && !externalId) throw new StewardError('MISSING_EXTERNAL_ID', '导入本地快照时需要 externalId，避免重复记录')
    const existing = externalId ? state.workUsage.find((entry) => entry.externalId === externalId) : null
    const record = {
      id: existing?.id || id('usage'),
      date: target,
      [unit]: value,
      unit,
      source,
      externalId,
      note: optionalText(payload.note, '备注', { max: 300 }),
      createdAt: existing?.createdAt || date.toISOString(),
      updatedAt: date.toISOString(),
    }
    if (existing) Object.assign(existing, record)
    else state.workUsage.push(record)
    this.#save(state, date)
    const review = this.#workReview(profile, state, today)
    return this.#response('work_usage_record', `已记录 ${target} 的工作用量 ${unit === 'tokens' ? `${value} tokens` : `¥${value.toFixed(2)}`}（${source === 'manual' ? '手动' : '本地快照'}）；本账与伙食费分账。${review.available ? review.summary : ''}`, { record, workReview: review })
  }

  workUsageReview() {
    const state = this.store.load()
    const profile = this.profileStore.load()
    const today = this.#today(state, this.#nowDate())
    const review = this.#workReview(profile, state, today)
    const mixedSummary = profile.mode === 'mixed' ? this.#mixedSummary(profile, this.#budgetStatus(state, today.slice(0, 7)), review) : null
    const summary = review.available ? review.summary : review.reason
    return this.#response('work_usage_review', mixedSummary ? `${summary}；混合模式：${mixedSummary.text}` : summary, { review, plan: profile.workUsagePlan, planHistory: profile.workUsagePlanHistory, mixedSummary })
  }

  healthCheck(payload) {
    const profile = this.profileStore.load()
    const result = evaluateHealth({ days: payload.days })
    const required = profile.healthMealMode === true
    return this.#response(
      'health_check',
      `${required ? '健康膳食模式已开启' : '健康膳食模式未开启，本次仅预览'}：${result.message}`,
      { required, ...result },
    )
  }
}

export function createSteward(options) {
  const builtInRecipes = options?.builtInRecipes ?? loadHowToCookRecipes().recipes
  const dshUsageFile = options && Object.prototype.hasOwnProperty.call(options, 'dshUsageFile') ? options.dshUsageFile : defaultDshUsageFile()
  const accountBalanceFile = options && Object.prototype.hasOwnProperty.call(options, 'accountBalanceFile') ? options.accountBalanceFile : defaultAccountBalanceFile()
  return new HomeSteward({ ...options, dshUsageFile, accountBalanceFile, builtInRecipes })
}
