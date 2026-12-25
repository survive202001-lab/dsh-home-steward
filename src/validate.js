import { StewardError } from './money.js'

const FORBIDDEN_PRIVATE_KEYS = new Set([
  'address',
  'phone',
  'mobile',
  'tel',
  'cookie',
  'cookies',
  'token',
  'apikey',
  'password',
  'passwd',
  'pwd',
  'secret',
  'authorization',
  'credential',
  'credentials',
  'login',
  'account',
  'idcard',
  'cardnumber',
])

export function assertPlainObject(value, label = '参数') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new StewardError('INVALID_ARGUMENT', `${label}必须是对象`)
  }
  return value
}

export function assertNoPrivateFields(value, path = 'payload', seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return
  if (seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoPrivateFields(entry, `${path}[${index}]`, seen))
    return
  }
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[-_\s]/g, '')
    if (FORBIDDEN_PRIVATE_KEYS.has(normalized)) {
      throw new StewardError(
        'PRIVACY_FIELD',
        `拒绝保存疑似隐私/凭证字段 ${path}.${key}；只记录 addressTag 等别名，不保存真实地址、电话、账号、Cookie、密钥`,
      )
    }
    assertNoPrivateFields(child, `${path}.${key}`, seen)
  }
}

export function requireText(value, label, { max = 80 } = {}) {
  if (typeof value !== 'string') throw new StewardError('INVALID_TEXT', `${label}必须是文字`)
  const text = value.trim().replace(/\s+/g, ' ')
  if (!text) throw new StewardError('INVALID_TEXT', `${label}不能为空`)
  if (text.length > max) throw new StewardError('INVALID_TEXT', `${label}不能超过 ${max} 个字符`)
  return text
}

export function optionalText(value, label, { max = 500 } = {}) {
  if (value === undefined || value === null || value === '') return ''
  return requireText(value, label, { max })
}

export function finiteNumber(value, label, { min = -Infinity, max = Infinity, exclusiveMin = false } = {}) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) throw new StewardError('INVALID_NUMBER', `${label}必须是有限数字`)
  if (exclusiveMin ? number <= min : number < min) {
    throw new StewardError('INVALID_NUMBER', `${label}必须${exclusiveMin ? '大于' : '不小于'} ${min}`)
  }
  if (number > max) throw new StewardError('INVALID_NUMBER', `${label}不能大于 ${max}`)
  return number
}

export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function requireDate(value, label) {
  if (isValidDate(value)) return value
  throw new StewardError('INVALID_DATE', `${label}必须是有效日期 YYYY-MM-DD：${value}`)
}

export function requireMonth(value, label = '月份') {
  if (typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && isValidDate(`${value}-01`)) return value
  throw new StewardError('INVALID_MONTH', `${label}必须是 YYYY-MM：${value}`)
}

export function dateInTimeZone(date, timeZone = 'Asia/Shanghai') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const pick = (type) => parts.find((part) => part.type === type)?.value
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

export function daysBetween(fromDate, toDate) {
  const from = Date.parse(`${fromDate}T00:00:00Z`)
  const to = Date.parse(`${toDate}T00:00:00Z`)
  return Math.round((to - from) / 86_400_000)
}

export function parseCapturedAt(value, nowDate) {
  if (value === undefined || value === null || value === '') return nowDate.toISOString()
  if (typeof value !== 'string') throw new StewardError('INVALID_TIME', 'capturedAt 必须是时间文字')
  let text = value.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) text = `${text}T00:00:00+08:00`
  else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(text)) {
    const withT = text.replace(' ', 'T')
    text = `${withT}${/^.*T\d{2}:\d{2}$/.test(withT) ? ':00' : ''}+08:00`
  }
  const parsed = new Date(text)
  if (Number.isNaN(parsed.getTime())) throw new StewardError('INVALID_TIME', `无法识别时间：${value}`)
  return parsed.toISOString()
}
