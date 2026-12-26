const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const pad = (n) => String(n).padStart(2, '0')
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
const parse = (s) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate()

function startInMonth(y, m, day) {
  const d = new Date(Date.UTC(y, m, 1))
  d.setUTCDate(Math.min(day, daysInMonth(y, m)))
  return d
}

/** Build the visible period [start, end) for an arbitrary monthly start day. */
export function periodBounds(today, monthStartDay, offset = 0) {
  let t = parse(today)
  let y = t.getUTCFullYear()
  let m = t.getUTCMonth()
  let start = startInMonth(y, m, monthStartDay)
  if (t < start) {
    m -= 1
    start = startInMonth(y, m, monthStartDay)
  }
  const monthAt = (delta) => {
    const tm = start.getUTCFullYear() * 12 + start.getUTCMonth() + delta
    return { y: Math.floor(tm / 12), m: ((tm % 12) + 12) % 12 }
  }
  const a = monthAt(offset)
  const b = monthAt(offset + 1)
  start = startInMonth(a.y, a.m, monthStartDay)
  const end = startInMonth(b.y, b.m, monthStartDay)
  return { start: fmt(start), end: fmt(end), exclusiveEnd: fmt(end) }
}

function isoDate(value, timezone) {
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const get = (t) => parts.find((p) => p.type === t)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

function add(events, iso, timezone, type, label, meta = {}) {
  const date = iso ? isoDate(iso, timezone) : null
  if (!date || !DATE_RE.test(date)) return
  events.push({ date, type, label, ...meta })
}

/**
 * Derive every heatmap mark from a real local ledger record. No AI inference,
 * no browser telemetry, and no invented activity on quiet days.
 */
export function buildDashboard({ state, profile, today, periodOffset = 0 }) {
  const tz = state.settings.timezone
  const offset = Number.isInteger(periodOffset) ? Math.max(-120, Math.min(120, periodOffset)) : 0
  const { start, end } = periodBounds(today, profile.monthStartDay, offset)
  const events = []
  for (const tx of state.transactions) {
    const dir = tx.type === 'refund' ? '退款' : '支出'
    add(events, tx.date, tz, tx.type, `${dir}：${tx.category} ¥${(tx.amountCents / 100).toFixed(2)}${tx.note ? ` · ${tx.note.slice(0, 44)}` : ''}`, { refId: tx.id })
  }
  for (const item of state.inventory) {
    add(events, item.createdAt, tz, 'inventory_add', `入库：${item.name} ${item.quantity}${item.unit}`, { refId: item.id })
    if (item.updatedAt && item.updatedAt !== item.createdAt) add(events, item.updatedAt, tz, 'inventory_update', `库存变动：${item.name} 现有 ${item.quantity}${item.unit}`, { refId: item.id })
  }
  for (const item of state.recipes) add(events, item.createdAt, tz, 'recipe_add', `新增菜谱：《${item.title}》`, { refId: item.id })
  for (const item of state.shoppingList) {
    add(events, item.createdAt, tz, 'shopping_add', `加入采购清单：${item.name}`, { refId: item.id })
    if (item.status !== 'open' && item.updatedAt) add(events, item.updatedAt, tz, `shopping_${item.status}`, `${item.status === 'bought' ? '已买' : '移出待买'}：${item.name}`, { refId: item.id })
  }
  for (const price of state.priceSnapshots) add(events, price.capturedAt, tz, 'price_add', `记录参考价：${price.itemName}`, { refId: price.id })
  if (profile.updatedAt && profile.updatedAt !== profile.createdAt) add(events, profile.updatedAt, tz, 'profile_update', '更新小管家设置', {})
  for (const entry of state.checkins || []) {
    if (entry.status === 'confirmed') {
      add(events, entry.confirmedAt || entry.updatedAt, tz, 'checkin_confirmed', `确认 ${entry.date} 消耗：${(entry.consumed || []).map((item) => `${item.name} ${item.quantity}${item.unit || ''}`).join('、') || '无扣减'}`, { refId: entry.id })
    } else if (entry.status === 'skipped') {
      add(events, entry.skippedAt || entry.updatedAt, tz, 'checkin_skipped', `跳过 ${entry.date} 消耗打卡${entry.reason ? `：${entry.reason.slice(0, 40)}` : ''}`, { refId: entry.id })
    } else if (entry.status === 'planned') {
      add(events, entry.createdAt, tz, 'checkin_planned', `记录 ${entry.date} 计划食材：${(entry.planned || []).map((item) => item.name).join('、')}`, { refId: entry.id })
    }
  }
  for (const record of state.workUsage || []) {
    const value = record.yuan !== undefined ? `¥${Number(record.yuan).toFixed(2)}` : `${Math.round(Number(record.tokens || 0))} tokens`
    add(events, record.createdAt, tz, 'work_usage', `记录工作用量：${value}${record.source === 'manual' ? '（手动）' : ''}`, { refId: record.id })
  }

  const byDate = new Map()
  for (const e of events) {
    if (e.date < start || e.date >= end) continue
    if (!byDate.has(e.date)) byDate.set(e.date, [])
    byDate.get(e.date).push(e)
  }
  const days = []
  for (let d = parse(start), stop = parse(end); d < stop; d = new Date(d.getTime() + 86400000)) {
    const date = fmt(d)
    const list = byDate.get(date) || []
    const count = list.length
    days.push({ date, weekday: d.getUTCDay(), count, level: count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : count <= 6 ? 3 : 4, events: list })
  }
  const totals = {}
  for (const d of days) for (const e of d.events) totals[e.type] = (totals[e.type] || 0) + 1
  return {
    period: { start, end, days: days.length, offset, nextOffset: offset + 1, prevOffset: offset - 1, label: `${start} 至 ${fmt(new Date(parse(end).getTime() - 86400000))}` },
    heatmap: days,
    activeDays: days.filter((d) => d.count > 0).length,
    totalActions: days.reduce((n, d) => n + d.count, 0),
    totals,
  }
}
