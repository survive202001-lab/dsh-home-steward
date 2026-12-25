export class StewardError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'StewardError'
    this.code = code
  }
}

export function parseYuanToCents(value, label = '金额', { allowZero = false } = {}) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new StewardError('INVALID_MONEY', `${label}必须是有限数字`)
    value = String(value)
  }
  if (typeof value !== 'string') throw new StewardError('INVALID_MONEY', `${label}必须是数字或字符串`)
  const text = value.trim().replace(/^¥/, '')
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text)
  if (!match) throw new StewardError('INVALID_MONEY', `${label}最多两位小数且不能为负数：${value}`)
  const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'))
  if (!Number.isSafeInteger(cents)) throw new StewardError('INVALID_MONEY', `${label}过大`)
  if (allowZero ? cents < 0 : cents <= 0) {
    throw new StewardError('INVALID_MONEY', allowZero ? `${label}不能为负数` : `${label}必须大于 0`)
  }
  return cents
}

export function formatYuan(cents) {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}¥${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

export function sumCents(items, pick = (item) => item.amountCents) {
  return items.reduce((total, item) => total + pick(item), 0)
}
