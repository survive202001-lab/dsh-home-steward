import fs from 'node:fs'
import { StewardError } from './money.js'
import { periodBounds } from './dashboard.js'
import { daysBetween, isValidDate } from './validate.js'

export const CHECKIN_STATUS = Object.freeze({ pending: '待确认', confirmed: '已确认', skipped: '已跳过' })
export const WORK_PLAN_LABELS = Object.freeze({
  monthly_reference: 'A · 月度总上限 + 每日参考进度',
  daily_monthly: 'B · 每日上限 + 月度上限',
  stage: 'C · 项目／任务阶段预算',
})
export const HEALTH_GROUPS = Object.freeze({ vegetable: '蔬菜', protein: '蛋白质', fruit: '水果' })
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const UNITS = ['yuan', 'tokens']
const pad = (n) => String(n).padStart(2, '0')
const addDay = (date, offset) => {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + offset)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}
const round = (value, digits = 2) => {
  const p = 10 ** digits
  return Math.round((value + Number.EPSILON) * p) / p
}
const checkDate = (value, label) => {
  if (!isValidDate(value)) throw new StewardError('INVALID_DATE', `${label}必须是有效日期 YYYY-MM-DD`)
  return value
}

export function normalizeCheckinSettings(raw, fallback = { enabled: true, time: '09:00' }) {
  const base = { enabled: fallback.enabled !== false, time: fallback.time || '09:00' }
  if (raw === undefined) return base
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new StewardError('INVALID_CHECKIN_SETTINGS', 'checkinSettings 必须是对象')
  return {
    enabled: raw.enabled === undefined ? base.enabled : raw.enabled === true,
    time: raw.time === undefined ? base.time : TIME_RE.test(String(raw.time)) ? String(raw.time) : (() => { throw new StewardError('INVALID_CHECKIN_TIME', '提醒时间必须是 HH:MM（24 小时制）') })(),
  }
}

function positiveLimit(value, label) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0 || number > 1_000_000_000) throw new StewardError('INVALID_USAGE_LIMIT', `${label}必须是大于 0 的有限数字`)
  return number
}

export function normalizeWorkUsagePlan(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new StewardError('INVALID_USAGE_PLAN', '用量计划必须是对象')
  const type = String(raw.type || '')
  if (!WORK_PLAN_LABELS[type]) throw new StewardError('INVALID_USAGE_PLAN', '用量计划类型只能是 monthly_reference、daily_monthly 或 stage')
  const unit = String(raw.unit || 'yuan')
  if (!UNITS.includes(unit)) throw new StewardError('INVALID_USAGE_UNIT', '用量单位只能是 yuan（人民币元）或 tokens')
  const meta = {}
  for (const key of ['id', 'createdAt', 'updatedAt', 'archivedAt', 'archiveReason']) {
    if (typeof raw[key] === 'string' && raw[key]) meta[key] = raw[key].slice(0, 120)
  }
  if (type === 'monthly_reference') {
    return { ...meta, type, unit, monthlyLimit: positiveLimit(raw.monthlyLimit, '月度上限') }
  }
  if (type === 'daily_monthly') {
    return {
      ...meta,
      type,
      unit,
      dailyLimit: positiveLimit(raw.dailyLimit, '每日上限'),
      monthlyLimit: positiveLimit(raw.monthlyLimit, '月度上限'),
    }
  }
  if (!Array.isArray(raw.stages) || raw.stages.length < 1 || raw.stages.length > 24) {
    throw new StewardError('INVALID_USAGE_STAGES', '阶段计划需要 1–24 个阶段')
  }
  const stages = raw.stages.map((stage, index) => {
    if (!stage || typeof stage !== 'object') throw new StewardError('INVALID_USAGE_STAGES', `第 ${index + 1} 个阶段格式不正确`)
    const startDate = checkDate(stage.startDate, `第 ${index + 1} 个阶段开始日期`)
    const endDate = checkDate(stage.endDate, `第 ${index + 1} 个阶段结束日期`)
    if (endDate <= startDate) throw new StewardError('INVALID_USAGE_STAGES', `第 ${index + 1} 个阶段结束日期必须晚于开始日期`)
    return {
      id: String(stage.id || `stage_${index + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40),
      name: String(stage.name || `阶段 ${index + 1}`).trim().slice(0, 80),
      startDate,
      endDate,
      limit: positiveLimit(stage.limit, `第 ${index + 1} 个阶段上限`),
      note: typeof stage.note === 'string' ? stage.note.trim().slice(0, 200) : '',
    }
  })
  for (let i = 0; i < stages.length; i += 1) {
    for (let j = i + 1; j < stages.length; j += 1) {
      if (stages[i].startDate < stages[j].endDate && stages[j].startDate < stages[i].endDate) {
        throw new StewardError('INVALID_USAGE_STAGES', '阶段时间不能重叠；同一时间只能生效一个阶段')
      }
    }
  }
  return { ...meta, type, unit, stages }
}

export function usageValue(record, unit) {
  return unit === 'tokens' ? Number(record.tokens || 0) : Number(record.yuan || 0)
}

function boundedUsage(records, start, end, unit, today) {
  return records
    .filter((r) => r.date >= start && r.date < end && (!today || r.date <= today))
    .reduce((sum, r) => sum + usageValue(r, unit), 0)
}

function usageLabel(unit, value) {
  return unit === 'tokens' ? `${Math.round(value).toLocaleString('zh-CN')} tokens` : `¥${value.toFixed(2)}`
}

function progressCheck(limit, used, elapsedDays, periodDays) {
  const timeProgress = periodDays > 0 ? (elapsedDays / periodDays) * 100 : 0
  const progress = limit > 0 ? (used / limit) * 100 : 0
  const expected = (limit * timeProgress) / 100
  const projected = elapsedDays > 0 ? (used / elapsedDays) * periodDays : used
  return {
    limit: round(limit),
    used: round(used),
    remaining: round(Math.max(0, limit - used)),
    overBy: round(Math.max(0, used - limit)),
    progressPercent: round(progress, 1),
    timeProgressPercent: round(timeProgress, 1),
    expectedToDate: round(expected),
    paceDelta: round(used - expected),
    projected: round(projected),
  }
}

/**
 * Deterministic local review. Records are deltas dated in the local timezone.
 * No records means "unavailable", never a made-up zero-consumption result.
 */
export function reviewWorkUsage(plan, records, { today, monthStartDay = 26 }) {
  if (!plan) return { available: false, reason: '尚未设置工作用量计划。', plan: null }
  const unit = plan.unit || 'yuan'
  // 只统计与当前计划同单位、有效且为正的记录；旧计划/另一单位的记录不能冒充 0 或混入合计。
  const valid = (Array.isArray(records) ? records : []).filter((r) => isValidDate(r.date) && r.unit === unit && Number.isFinite(usageValue(r, unit)) && usageValue(r, unit) > 0)
  const month = periodBounds(today, monthStartDay, 0)
  const periodDays = daysBetween(month.start, month.exclusiveEnd)
  const elapsedDays = Math.max(1, Math.min(periodDays, daysBetween(month.start, today) + 1))
  if (plan.type === 'stage') {
    const stage = plan.stages.find((s) => s.startDate <= today && today < s.endDate)
    if (!stage) return { available: false, plan, unit, reason: '当前无生效阶段，不用区间外用量硬摊。', coverage: 'none' }
    const stageDays = daysBetween(stage.startDate, stage.endDate)
    const stageElapsed = Math.max(1, Math.min(stageDays, daysBetween(stage.startDate, today) + 1))
    if (!boundedUsage(valid, stage.startDate, stage.endDate, unit, today)) {
      return { available: false, plan, unit, type: plan.type, stage, stageName: stage.name, reason: `${stage.name} 尚无同单位的可信用量记录；系统不会虚构用量或金额。`, coverage: 'none' }
    }
    const used = boundedUsage(valid, stage.startDate, stage.endDate, unit, today)
    const check = progressCheck(stage.limit, used, stageElapsed, stageDays)
    const status = used > stage.limit ? 'over' : check.progressPercent >= 80 ? 'watch' : 'on-track'
    return {
      available: true, plan, unit, type: plan.type, stage, stageName: stage.name, coverage: 'recorded-only',
      period: { start: stage.startDate, end: stage.endDate, days: stageDays, elapsedDays: stageElapsed }, ...check, status,
      statusLabel: status === 'over' ? '已超限' : status === 'watch' ? '接近上限' : '正常',
      summary: `${stage.name}：${usageLabel(unit, used)} / ${usageLabel(unit, stage.limit)}，${status === 'over' ? '已超限' : status === 'watch' ? '接近上限' : '正常'}`,
    }
  }
  const monthRecords = valid.filter((r) => r.date >= month.start && r.date < month.exclusiveEnd && r.date <= today)
  if (!monthRecords.length) {
    return { available: false, plan, unit, type: plan.type, reason: '本周期尚无同单位的可信用量记录。请手动记一笔或配置本地快照；系统不会虚构用量或金额。', coverage: 'none' }
  }
  const monthUsed = boundedUsage(valid, month.start, month.exclusiveEnd, unit, today)
  const monthly = progressCheck(plan.monthlyLimit, monthUsed, elapsedDays, periodDays)
  let status = monthUsed > plan.monthlyLimit ? 'over' : monthly.progressPercent >= 80 || monthUsed > monthly.expectedToDate ? 'watch' : 'on-track'
  let result = {
    available: true, plan, unit, type: plan.type, coverage: 'recorded-only',
    period: { start: month.start, end: month.exclusiveEnd, days: periodDays, elapsedDays }, ...monthly, status,
  }
  if (plan.type === 'daily_monthly') {
    const dailyUsed = boundedUsage(valid, today, addDay(today, 1), unit, today)
    const daily = progressCheck(plan.dailyLimit, dailyUsed, 1, 1)
    daily.status = dailyUsed > plan.dailyLimit ? 'over' : daily.progressPercent >= 80 ? 'watch' : 'on-track'
    if (daily.status === 'over') status = 'over'
    else if (daily.status === 'watch' && status === 'on-track') status = 'watch'
    result = { ...result, status, daily, monthly, trigger: status === 'over' ? (dailyUsed > plan.dailyLimit ? 'day' : 'month') : status === 'watch' ? (daily.status === 'watch' ? 'day' : 'month') : 'none' }
  }
  result.statusLabel = status === 'over' ? '已超限' : status === 'watch' ? '接近上限' : '正常'
  result.summary = `${WORK_PLAN_LABELS[plan.type]}：周期 ${usageLabel(unit, monthUsed)} / ${usageLabel(unit, plan.monthlyLimit)}，${result.statusLabel}${plan.type === 'daily_monthly' ? `；今日 ${usageLabel(unit, result.daily.used)} / ${usageLabel(unit, plan.dailyLimit)}` : ''}`
  return result
}

export function loadUsageSnapshot(file) {
  if (!file) return { records: [], reason: '未配置本地用量快照。' }
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.records) ? raw.records : []
    return { records: list, reason: null }
  } catch (error) {
    return { records: [], reason: `本地用量快照不可用：${error.code || '读取失败'}` }
  }
}

const FOOD_WORDS = {
  vegetable: ['菜', '白菜', '番茄', '西红柿', '胡萝卜', '洋葱', '黄瓜', '青椒', '辣椒', '萝卜', '南瓜', '冬瓜', '丝瓜', '苦瓜', '蘑菇', '菇', '木耳', '海带', '豆芽', '芹菜', '韭菜', '菠菜', '生菜', '西兰花', '菜花', '茄子', '豆角', '豌豆', '玉米', '土豆', '红薯', '山药', '藕', '笋', '蒜', '葱'],
  protein: ['鸡蛋', '鸭蛋', '蛋', '鸡胸', '鸡肉', '鸡腿', '牛奶', '羊奶', '奶', '豆腐', '豆干', '豆皮', '腐竹', '豆浆', '黄豆', '黑豆', '鹰嘴豆', '扁豆', '芸豆', '花生', '芝麻', '鱼', '虾', '蟹', '贝', '瘦肉', '猪肉', '牛肉', '羊肉', '火腿', '香肠', '肉', '鱿鱼', '章鱼', '海参'],
  fruit: ['苹果', '香蕉', '蜜橘', '橘', '橙', '柚', '梨', '蓝莓', '草莓', '桃', '莓', '葡萄', '猕猴桃', '柠檬', '芒果', '菠萝', '火龙果', '牛油果', '荔枝', '龙眼', '樱桃', '西瓜', '哈密瓜', '石榴', '柿子', '山楂', '無花果', '无花果', '枇杷', '杨梅', '椰子'],
}

export function classifyFood(name, explicitGroup) {
  if (explicitGroup && HEALTH_GROUPS[explicitGroup]) return [explicitGroup]
  const text = String(name || '').trim().toLowerCase()
  if (!text) return []
  const groups = []
  for (const group of Object.keys(FOOD_WORDS)) {
    if (group === 'fruit' && /果汁|果酱|果干|蜜饯|水果糖/.test(text)) continue
    if (FOOD_WORDS[group].some((word) => text.includes(word))) groups.push(group)
  }
  // 番茄按蔬菜管理；鸡蛋果不是鸡蛋，避免把水果误算成蛋白质。
  if (text.includes('鸡蛋果')) return groups.filter((g) => g !== 'protein')
  return groups
}

export function healthCheck({ days }) {
  if (!Array.isArray(days) || days.length === 0 || days.length > 31) throw new StewardError('INVALID_HEALTH_DAYS', 'days 需要是 1–31 天的数组')
  const results = days.map((day, index) => {
    if (!day || typeof day !== 'object') throw new StewardError('INVALID_HEALTH_DAYS', `第 ${index + 1} 天格式不正确`)
    const date = checkDate(day.date, `第 ${index + 1} 天日期`)
    const ingredients = Array.isArray(day.ingredients) ? day.ingredients : []
    const covered = { vegetable: false, protein: false, fruit: false }
    for (const item of ingredients) {
      const name = typeof item === 'string' ? item : item?.name
      const groups = classifyFood(name, typeof item === 'object' ? item?.group : undefined)
      for (const group of groups) covered[group] = true
    }
    const missing = Object.keys(HEALTH_GROUPS).filter((group) => !covered[group])
    const exception = typeof day.exception === 'string' ? day.exception.trim().slice(0, 300) : ''
    return { date, covered, missing, exception, ok: !exception && missing.length === 0, excused: Boolean(exception) }
  })
  return {
    ok: results.every((day) => day.ok),
    allCoveredOrExcused: results.every((day) => day.ok || day.excused),
    days: results,
    message: results.every((day) => day.ok) ? '每天均覆盖蔬菜、蛋白质和水果。' : '存在未覆盖项或例外；例外只备注，不算达标。',
  }
}
