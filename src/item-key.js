import { StewardError } from './money.js'

const SPEC_TOKEN_RE = /^\d+(?:\.\d+)?(?:g|kg|ml|l|克|千克|斤|毫升|升|袋|盒|包|瓶|罐|桶|份|个|枚|支|卷|提)$/i

export function normalizeAlias(value) {
  if (typeof value !== 'string') return ''
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

export function normalizeItemPart(value) {
  return normalizeAlias(String(value ?? '')).replace(
    /(\d)\s+(?=(?:g|kg|ml|l|克|千克|斤|毫升|升)(?:\s|$))/gi,
    '$1',
  )
}

export function canonicalizeItemKey(value) {
  return normalizeAlias(value)
    .split('|')
    .map((part) => normalizeItemPart(part))
    .filter(Boolean)
    .join('|')
}

export function buildCanonicalKey({ itemName, variant = '', spec = '' } = {}) {
  const tokens = [itemName, variant, spec].map((part) => normalizeItemPart(part)).filter(Boolean)
  if (tokens.length === 0) {
    throw new StewardError('ITEM_REQUIRED', 'itemName（或 itemKey）不能为空')
  }
  return tokens.join('|')
}

export function keyFromPhrase(phrase) {
  const text = String(phrase ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ')
  if (!text) throw new StewardError('ITEM_REQUIRED', 'itemName（或 itemKey）不能为空')
  const parts = text.split(' ').filter(Boolean)
  if (parts.length > 1) {
    const last = normalizeItemPart(parts[parts.length - 1]).replace(/\s+/g, '')
    if (SPEC_TOKEN_RE.test(last)) {
      return [...parts.slice(0, -1), last].map((part) => normalizeItemPart(part)).join('|')
    }
  }
  return parts.map((part) => normalizeItemPart(part)).join('|')
}

export function specFromItemKey(itemKey) {
  const tokens = canonicalizeItemKey(itemKey).split('|').filter(Boolean)
  const last = tokens[tokens.length - 1] || ''
  return SPEC_TOKEN_RE.test(last.replace(/\s+/g, '')) ? last : ''
}

/**
 * Resolve user input to a canonical item_key. Exact aliases win over parsing
 * because "金丝熊" and "侏儒" are different pets even when both are 仓鼠粮.
 */
export function resolveItemKey(payload, db) {
  const rawKey = payload.itemKey ?? payload.item_key
  const rawName = payload.itemName ?? payload.item_name ?? payload.query
  if (typeof rawKey === 'string' && rawKey.trim()) {
    const alias = normalizeAlias(rawKey)
    if (!alias.includes('|')) {
      const found = db.prepare('SELECT item_key FROM item_aliases WHERE alias = ?').get(alias)
      if (found) return { itemKey: found.item_key, viaAlias: true }
    }
    return { itemKey: canonicalizeItemKey(rawKey), viaAlias: false }
  }
  if (typeof rawName !== 'string' || !rawName.trim()) {
    throw new StewardError('ITEM_REQUIRED', '请提供 itemKey、itemName 或 query')
  }
  const hasStructuredParts = Boolean(payload.variant || payload.spec)
  if (!hasStructuredParts) {
    const alias = normalizeAlias(rawName)
    const found = db.prepare('SELECT item_key FROM item_aliases WHERE alias = ?').get(alias)
    if (found) return { itemKey: found.item_key, viaAlias: true }
    return { itemKey: keyFromPhrase(rawName), viaAlias: false }
  }
  return {
    itemKey: buildCanonicalKey({ itemName: rawName, variant: payload.variant, spec: payload.spec }),
    viaAlias: false,
  }
}

export function looksLikeSpec(value) {
  return SPEC_TOKEN_RE.test(normalizeItemPart(value).replace(/\s+/g, ''))
}
