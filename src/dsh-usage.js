import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function resolveDshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

export function defaultDshUsageFile() {
  if (process.env.HOME_STEWARD_READ_DSH_USAGE === '0') return null
  return process.env.HOME_STEWARD_DSH_USAGE_FILE || path.join(resolveDshHome(), '.dshw-usage.json')
}

export function defaultAccountBalanceFile() {
  if (process.env.HOME_STEWARD_READ_DSH_USAGE === '0') return null
  return process.env.HOME_STEWARD_ACCOUNT_BALANCE_FILE || path.join(resolveDshHome(), '.dshw-steward-account-balance.json')
}

function finiteNonNegative(value) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : null
}

// The DeepSeek account ledger on this machine records the billed CNY amount,
// including the consumption of the steward conversation itself. It contains no
// chat messages. There is deliberately no token reconstruction from session logs.
export function loadDshUsageActivity(file = defaultDshUsageFile()) {
  if (!file) return { available: false, reason: '已关闭 DSH 账号消费读取。', days: [], currency: 'CNY' }
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!raw || typeof raw !== 'object' || !raw.history || typeof raw.history !== 'object' || Array.isArray(raw.history)) {
      return { available: false, reason: 'DeepSeek 账号消费账本格式无法识别。', days: [], currency: 'CNY' }
    }
    const costs = new Map()
    for (const [date, value] of Object.entries(raw.history)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
      const amount = finiteNonNegative(value)
      if (amount !== null) costs.set(date, amount)
    }
    const today = /^\d{4}-\d{2}-\d{2}$/.test(raw.date || '') ? raw.date : null
    const todayAmount = finiteNonNegative(raw.todayUsage)
    if (today && todayAmount !== null) costs.set(today, todayAmount)
    if (!costs.size) return { available: false, reason: 'DeepSeek 账号账本里还没有每日消费。', days: [], currency: 'CNY' }
    const days = [...costs.entries()]
      .map(([date, costYuan]) => ({ date, costYuan: Number(costYuan.toFixed(6)) }))
      .sort((a, b) => b.date.localeCompare(a.date))
    let updatedAt = null
    try { updatedAt = fs.statSync(file).mtime.toISOString() } catch {}
    return {
      available: true,
      source: 'DeepSeek账号本机账本',
      currency: 'CNY',
      today,
      todayYuan: today ? (costs.get(today) ?? 0) : 0,
      latestDate: days[0]?.date || null,
      latestYuan: days[0]?.costYuan ?? 0,
      lastBalanceYuan: finiteNonNegative(raw.lastBalance),
      updatedAt,
      days,
    }
  } catch (error) {
    return {
      available: false,
      reason: error.code === 'ENOENT' ? '未找到 DeepSeek 账号消费账本。' : 'DeepSeek 账号消费账本读取失败。',
      days: [],
      currency: 'CNY',
    }
  }
}

export function dshUsageToRecords(activity) {
  if (!activity?.available || !Array.isArray(activity.days)) return []
  return activity.days
    .filter((day) => day.costYuan > 0)
    .map((day) => ({
      date: day.date,
      unit: 'yuan',
      yuan: day.costYuan,
      source: 'dsh-auto-snapshot',
      externalId: `dsh-account:yuan:${day.date}`,
      note: '本机 DeepSeek 账号每日消费账本（含当前小管家自身消耗）',
    }))
}

function cleanCurrency(value) {
  const currency = String(value || 'CNY').toUpperCase()
  return /^[A-Z]{3}$/.test(currency) ? currency : 'CNY'
}

function cleanTimestamp(value) {
  if (typeof value !== 'string') return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

// Normalize only the two wallet groups DSH exposes for the signed-in account.
// Never persist account identifiers, tokens, cookies, or the raw service reply.
export function normalizeAccountBalance(result, fetchedAt = new Date()) {
  if (!result || result.status !== 'ready') {
    return { available: false, code: 'BALANCE_NOT_READY', reason: `账号余额接口未就绪（${String(result?.status || 'unknown')}）。` }
  }
  const normal = (Array.isArray(result.value) ? result.value : []).map((wallet) => ({
    currency: cleanCurrency(wallet?.currency),
    balance: finiteNonNegative(wallet?.balance),
  })).filter((wallet) => wallet.balance !== null)
  const bonus = (Array.isArray(result.bonusWallets) ? result.bonusWallets : []).map((wallet) => ({
    currency: cleanCurrency(wallet?.currency),
    balance: finiteNonNegative(wallet?.balance),
  })).filter((wallet) => wallet.balance !== null)
  const all = [...normal, ...bonus]
  if (!all.length) return { available: false, code: 'NO_WALLET', reason: '账号没有可读取的余额钱包。' }
  const positive = all.filter((wallet) => wallet.balance > 0)
  const currency = (positive.find((wallet) => wallet.currency === 'CNY') || positive[0] || all.find((wallet) => wallet.currency === 'CNY') || all[0]).currency
  const sum = (wallets) => wallets.filter((wallet) => wallet.currency === currency).reduce((total, wallet) => total + wallet.balance, 0)
  const recharge = sum(normal)
  const bonusBalance = sum(bonus)
  const timestamp = fetchedAt instanceof Date ? fetchedAt : new Date(fetchedAt)
  return {
    available: true,
    source: 'DSH账号服务',
    currency,
    totalBalance: Number((recharge + bonusBalance).toFixed(6)),
    rechargeBalance: Number(recharge.toFixed(6)),
    bonusBalance: Number(bonusBalance.toFixed(6)),
    fetchedAt: Number.isNaN(timestamp.getTime()) ? new Date().toISOString() : timestamp.toISOString(),
  }
}

export async function fetchDeepSeekAccountBalance(account, context = {}) {
  if (!account || typeof account.getBalance !== 'function') {
    return { available: false, code: 'ACCOUNT_SERVICE_UNAVAILABLE', reason: '当前 DSH 没有可用的账号余额服务。' }
  }
  try {
    const result = await account.getBalance({
      version: String(context.version || process.env.DSH_CLIENT_VERSION || process.env.DSH_VERSION || 'unknown'),
      locale: String(context.locale || process.env.DSH_LOCALE || 'zh_CN'),
      timezoneOffsetSeconds: Number.isFinite(context.timezoneOffsetSeconds) ? context.timezoneOffsetSeconds : -new Date().getTimezoneOffset() * 60,
    })
    return normalizeAccountBalance(result, context.now instanceof Date ? context.now : new Date())
  } catch (error) {
    const detail = String(error?.message || error || '').replace(/\s+/g, ' ').slice(0, 120)
    return { available: false, code: 'ACCOUNT_BALANCE_FAILED', reason: `账号余额刷新失败${detail ? `：${detail}` : '，请稍后重试。'}` }
  }
}

export function loadCachedAccountBalance(file = defaultAccountBalanceFile()) {
  if (!file) return { available: false, reason: '未启用账号余额缓存。' }
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    const totalBalance = finiteNonNegative(raw?.totalBalance)
    const fetchedAt = cleanTimestamp(raw?.fetchedAt)
    if (totalBalance === null || !fetchedAt) return { available: false, reason: '账号余额缓存格式无法识别，请重新刷新。' }
    return {
      available: true,
      source: 'DSH账号服务',
      currency: cleanCurrency(raw.currency),
      totalBalance: Number(totalBalance.toFixed(6)),
      rechargeBalance: finiteNonNegative(raw?.rechargeBalance),
      bonusBalance: finiteNonNegative(raw?.bonusBalance),
      fetchedAt,
    }
  } catch (error) {
    return { available: false, reason: error.code === 'ENOENT' ? '尚未手动刷新账号余额。' : '账号余额缓存读取失败，请重新刷新。' }
  }
}

export function saveCachedAccountBalance(file, balance) {
  if (!file || !balance?.available) return false
  const clean = {
    version: 1,
    currency: cleanCurrency(balance.currency),
    totalBalance: finiteNonNegative(balance.totalBalance),
    rechargeBalance: finiteNonNegative(balance.rechargeBalance),
    bonusBalance: finiteNonNegative(balance.bonusBalance),
    fetchedAt: cleanTimestamp(balance.fetchedAt),
  }
  if (clean.totalBalance === null || !clean.fetchedAt) return false
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(clean, null, 2)}\n`, 'utf8')
    fs.renameSync(temporary, file)
    return true
  } finally {
    try { fs.rmSync(temporary, { force: true }) } catch {}
  }
}
