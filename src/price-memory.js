import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { StewardError } from './money.js'
import {
  assertNoPrivateFields,
  assertPlainObject,
  finiteNumber,
  optionalText,
  parseCapturedAt,
  requireText,
} from './validate.js'
import {
  canonicalizeItemKey,
  normalizeAlias,
  normalizeItemPart,
  resolveItemKey,
  specFromItemKey,
} from './item-key.js'
import { PreferenceStore, defaultPreferencesFile } from './preferences.js'

const here = path.dirname(fileURLToPath(import.meta.url))

export const PRICE_SCHEMA_VERSION = 1
export const PRICE_NOTICE =
  '本地参考：只使用你写入本机 SQLite 的观测与偏好；未联网搜索、未调用模型。过期价只作历史，不应当前价；最终以下单结算页为准。'

export const PLATFORM_VALUES = ['jd', 'dingdong', 'search', 'manual']
export const SOURCE_TYPES = ['api', 'ocr', 'serp', 'manual']
export const CHANNEL_VALUES = ['morning', 'night', 'normal', 'promo']
export const PROMO_TYPES = ['none', 'discount', 'coupon', 'member', 'bundle', 'deposit']
export const TTL_HOURS = { fresh: 24, packaged: 14 * 24, household: 30 * 24 }

const PLATFORM_ALIASES = new Map([
  ['jd', 'jd'],
  ['京东', 'jd'],
  ['京东自营', 'jd'],
  ['dingdong', 'dingdong'],
  ['叮咚', 'dingdong'],
  ['叮咚买菜', 'dingdong'],
  ['search', 'search'],
  ['搜索', 'search'],
  ['manual', 'manual'],
  ['手动', 'manual'],
])

const CONDITIONAL_PROMOS = new Set(['coupon', 'member', 'bundle', 'deposit'])
const NON_STANDARD_MARKERS = ['低至', '已省', '搭配购', '倒计时', '万人爆品', '起售价', '到手价', '定金', '券后价', '会员价']

export function defaultPriceDbFile() {
  return process.env.HOME_STEWARD_PRICE_DB || path.resolve(here, '..', 'data', 'price_db.sqlite')
}

function round(value, digits = 2) {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

function nowDateFrom(now) {
  const value = typeof now === 'function' ? now() : now
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new StewardError('INVALID_TIME', '当前时间无效')
  return date
}

function normalizePlatform(value) {
  const raw = String(value ?? 'manual').trim()
  const platform = PLATFORM_ALIASES.get(raw.toLowerCase()) ?? PLATFORM_ALIASES.get(raw)
  if (!platform) {
    throw new StewardError('INVALID_PLATFORM', `platform 只支持 jd / dingdong / search / manual：${value}`)
  }
  return platform
}

function normalizeChannel(value) {
  const channel = String(value ?? 'normal').trim().toLowerCase()
  if (!CHANNEL_VALUES.includes(channel)) {
    throw new StewardError('INVALID_CHANNEL', `channel 只支持 ${CHANNEL_VALUES.join(' / ')}：${value}`)
  }
  return channel
}

function normalizePromoType(value) {
  const promo = String(value ?? 'none').trim().toLowerCase()
  if (!PROMO_TYPES.includes(promo)) {
    throw new StewardError('INVALID_PROMO_TYPE', `promoType 只支持 ${PROMO_TYPES.join(' / ')}：${value}`)
  }
  return promo
}

function inferPromoType(text) {
  if (/券后|优惠券/.test(text)) return 'coupon'
  if (/会员/.test(text)) return 'member'
  if (/搭配购|组合购/.test(text)) return 'bundle'
  if (/定金|预售/.test(text)) return 'deposit'
  if (/低至|已省|折|特价|秒杀/.test(text)) return 'discount'
  return 'none'
}

function nullablePrice(value, label) {
  if (value === undefined || value === null || value === '') return null
  return round(finiteNumber(value, label, { min: 0, exclusiveMin: true }), 2)
}

function observationView(row, nowMs) {
  if (!row) return null
  const capturedMs = Date.parse(row.captured_at)
  const expiresMs = row.expires_at ? Date.parse(row.expires_at) : null
  return {
    id: Number(row.id),
    itemKey: row.item_key,
    rawTitle: row.raw_title ?? '',
    platform: row.platform,
    sourceType: row.source_type,
    channel: row.channel,
    addressTag: row.address_tag ?? null,
    spec: row.spec ?? null,
    unit: row.unit ?? null,
    price: row.price,
    originalPrice: row.original_price,
    promoType: row.promo_type,
    priceMin: row.price_min,
    priceMax: row.price_max,
    currency: row.currency,
    capturedAt: row.captured_at,
    expiresAt: row.expires_at,
    confidence: row.confidence,
    needsReview: Boolean(row.needs_review),
    sourceUrl: row.source_url ?? null,
    note: row.note ?? '',
    isExpired: expiresMs !== null && nowMs >= expiresMs,
    ttlHours: expiresMs === null ? null : Math.round(((expiresMs - capturedMs) / 3_600_000) * 100) / 100,
  }
}

function priceRangeText(observation) {
  const min = observation.priceMin ?? observation.price
  const max = observation.priceMax ?? observation.price
  if (min === null || max === null) return '无可用价格'
  const format = (value) => `¥${Number(value).toFixed(2)}`
  return min === max ? format(min) : `${format(min)}–${format(max)}`
}

export class PriceMemory {
  constructor({ dbFile = defaultPriceDbFile(), preferencesFile = defaultPreferencesFile(), preferences, now } = {}) {
    this.dbFile = path.resolve(dbFile)
    this.preferences = preferences || new PreferenceStore(preferencesFile)
    this.now = now || (() => new Date())
  }

  #open() {
    fs.mkdirSync(path.dirname(this.dbFile), { recursive: true })
    let db
    try {
      db = new DatabaseSync(this.dbFile)
      db.exec('PRAGMA busy_timeout = 3000;')
      this.#ensureSchema(db)
      return db
    } catch (error) {
      try {
        db?.close()
      } catch {
        // ignore close error while reporting the original failure
      }
      if (error instanceof StewardError) throw error
      throw new StewardError('PRICE_DB_ERROR', `无法打开价格库 ${this.dbFile}：${error.message}`)
    }
  }

  #ensureSchema(db) {
    const existingVersion = Number(db.prepare('PRAGMA user_version').get().user_version)
    if (!Number.isInteger(existingVersion) || existingVersion < 0) {
      throw new StewardError('PRICE_DB_VERSION', `价格库版本无效（${existingVersion}），拒绝继续操作`)
    }
    if (existingVersion !== 0 && existingVersion !== PRICE_SCHEMA_VERSION) {
      throw new StewardError(
        'PRICE_DB_VERSION',
        `价格库版本为 ${existingVersion}，当前小管家只支持版本 ${PRICE_SCHEMA_VERSION}；拒绝降级、覆盖或改写既有库，请升级小管家或改用新的库文件`,
      )
    }
    const schemaSql = `
      CREATE TABLE IF NOT EXISTS price_observations (
        id INTEGER PRIMARY KEY,
        item_key TEXT NOT NULL,
        raw_title TEXT,
        platform TEXT NOT NULL CHECK (platform IN ('jd', 'dingdong', 'search', 'manual')),
        source_type TEXT NOT NULL CHECK (source_type IN ('api', 'ocr', 'serp', 'manual')),
        channel TEXT NOT NULL CHECK (channel IN ('morning', 'night', 'normal', 'promo')),
        address_tag TEXT,
        spec TEXT,
        unit TEXT,
        price REAL,
        original_price REAL,
        promo_type TEXT NOT NULL DEFAULT 'none' CHECK (promo_type IN ('none', 'discount', 'coupon', 'member', 'bundle', 'deposit')),
        price_min REAL,
        price_max REAL,
        currency TEXT NOT NULL DEFAULT 'CNY',
        captured_at TEXT NOT NULL,
        expires_at TEXT,
        confidence REAL,
        needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
        source_url TEXT,
        note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_price_lookup
        ON price_observations (item_key, platform, address_tag, channel, spec, captured_at DESC);
      CREATE TABLE IF NOT EXISTS item_aliases (
        alias TEXT PRIMARY KEY,
        item_key TEXT NOT NULL
      );
    `
    if (existingVersion === 0) {
      db.exec('BEGIN IMMEDIATE;')
      try {
        db.exec(schemaSql)
        db.exec(`PRAGMA user_version = ${PRICE_SCHEMA_VERSION};`)
        db.exec('COMMIT;')
      } catch (error) {
        try {
          db.exec('ROLLBACK;')
        } catch {
          // preserve the original schema error
        }
        throw error
      }
      return
    }
    // 已标记为当前版本的库不重复写入 user_version，普通读取不产生额外写事务。
    db.exec(schemaSql)
  }

  #withDb(callback) {
    const db = this.#open()
    try {
      return callback(db)
    } catch (error) {
      if (error instanceof StewardError) throw error
      throw new StewardError('PRICE_DB_ERROR', `价格库操作失败：${error.message}`)
    } finally {
      db.close()
    }
  }

  #now() {
    return nowDateFrom(this.now)
  }

  #stats(db) {
    return {
      observations: Number(db.prepare('SELECT COUNT(*) AS count FROM price_observations').get().count),
      aliases: Number(db.prepare('SELECT COUNT(*) AS count FROM item_aliases').get().count),
      schemaVersion: Number(db.prepare('PRAGMA user_version').get().user_version),
    }
  }

  dispatch(action, payload = {}) {
    const args = assertPlainObject(payload, 'payload')
    assertNoPrivateFields(args)
    const handlers = {
      price_memory_init: () => this.init(),
      price_memory_add: () => this.add(args),
      price_memory_query: () => this.query(args),
      price_memory_history: () => this.history(args),
      price_memory_alias_add: () => this.aliasAdd(args),
      preference_get: () => this.preferenceGet(args),
      preference_list: () => this.preferenceList(),
    }
    const handler = handlers[action]
    if (!handler) throw new StewardError('UNKNOWN_ACTION', `价格记忆未知动作：${action}`)
    return handler()
  }

  init() {
    return this.#withDb((db) => {
      const stats = this.#stats(db)
      const preferences = this.preferences.load()
      return {
        ok: true,
        action: 'price_memory_init',
        summary: `价格库已就绪（${stats.observations} 条观测，${stats.aliases} 个别名）；偏好文件 ${preferences.exists ? `${preferences.items.length} 项（${preferences.status}）` : '尚未创建'}。`,
        data: {
          dbFile: this.dbFile,
          schemaVersion: stats.schemaVersion,
          observations: stats.observations,
          aliases: stats.aliases,
          preferencesFile: preferences.path,
          preferencesExists: preferences.exists,
          preferencesStatus: preferences.status,
          preferencesCount: preferences.items.length,
          ttlHours: TTL_HOURS,
        },
        notice: PRICE_NOTICE,
      }
    })
  }

  add(payload) {
    const nowDate = this.#now()
    const nowMs = nowDate.getTime()
    return this.#withDb((db) => {
      const { itemKey, viaAlias } = resolveItemKey(payload, db)
      const platform = normalizePlatform(payload.platform)
      const sourceType = String(payload.sourceType ?? payload.source_type ?? 'manual').trim().toLowerCase()
      if (!SOURCE_TYPES.includes(sourceType)) {
        throw new StewardError('INVALID_SOURCE_TYPE', `sourceType 只支持 ${SOURCE_TYPES.join(' / ')}：${payload.sourceType}`)
      }
      const explicitChannel = payload.channel
      const channel = normalizeChannel(explicitChannel ?? (platform === 'dingdong' ? undefined : 'normal'))
      const addressTag = optionalText(payload.addressTag ?? payload.address_tag, 'addressTag', { max: 30 })
      if (platform === 'dingdong') {
        if (!addressTag) throw new StewardError('ADDRESS_REQUIRED', '叮咚价格必须带 addressTag（如 家/公司）')
        if (!['morning', 'night'].includes(channel)) {
          throw new StewardError('CHANNEL_REQUIRED', '叮咚价格必须带 channel=morning 或 night')
        }
      }
      const spec = normalizeItemPart(payload.spec ?? specFromItemKey(itemKey))
      const unit = optionalText(payload.unit, 'unit', { max: 20 })
      const rawTitle = optionalText(payload.rawTitle ?? payload.raw_title ?? itemKey, 'rawTitle', { max: 200 })
      const sourceUrl = optionalText(payload.sourceUrl ?? payload.source_url, 'sourceUrl', { max: 500 })
      const note = optionalText(payload.note, 'note', { max: 500 })
      const promoText = optionalText(payload.promoText ?? payload.promo_text, 'promoText', { max: 120 })
      const category = String(payload.category ?? 'packaged').trim().toLowerCase()
      if (!Object.hasOwn(TTL_HOURS, category)) {
        throw new StewardError('INVALID_CATEGORY', `category 只支持 ${Object.keys(TTL_HOURS).join(' / ')}：${payload.category}`)
      }

      const rawConfidence = payload.confidence ?? (sourceType === 'manual' ? 1 : 0.7)
      const confidence = round(finiteNumber(rawConfidence, 'confidence', { min: 0, max: 1 }), 4)
      const capturedAt = parseCapturedAt(payload.capturedAt ?? payload.captured_at, nowDate)
      const expiresAt = new Date(Date.parse(capturedAt) + TTL_HOURS[category] * 3_600_000).toISOString()

      let price = nullablePrice(payload.price ?? payload.priceYuan, 'price')
      const originalPrice = nullablePrice(payload.originalPrice ?? payload.original_price ?? payload.originalPriceYuan, 'originalPrice')
      if (price === null && payload.needsReview !== true && payload.needs_review !== true) {
        throw new StewardError('PRICE_REQUIRED', 'price 必须是大于 0 的数字；解析失败的记录请显式标记 needsReview=true')
      }
      let priceMin = nullablePrice(payload.priceMin ?? payload.price_min, 'priceMin') ?? price
      let priceMax = nullablePrice(payload.priceMax ?? payload.price_max, 'priceMax') ?? price
      if (priceMin !== null && priceMax !== null) {
        if (priceMax < priceMin) throw new StewardError('INVALID_RANGE', 'priceMax 不能低于 priceMin')
        if (price !== null && (price < priceMin || price > priceMax)) {
          throw new StewardError('INVALID_RANGE', 'price 必须位于 priceMin 与 priceMax 之间')
        }
      }

      const reviewReasons = []
      let promoType = normalizePromoType(payload.promoType ?? payload.promo_type)
      const markerText = `${rawTitle} ${promoText}`
      const nonStandardMarker = NON_STANDARD_MARKERS.find((marker) => markerText.includes(marker))
      if (nonStandardMarker && promoType === 'none') promoType = inferPromoType(markerText)
      const nonStandardPrice = Boolean(nonStandardMarker) || CONDITIONAL_PROMOS.has(promoType)
      if (payload.priceKind && payload.priceKind !== 'current') {
        reviewReasons.push(`price_kind:${payload.priceKind}`)
      }
      if (nonStandardPrice) {
        price = null
        priceMin = null
        priceMax = null
        reviewReasons.push(nonStandardMarker ? `non_standard_marker:${nonStandardMarker}` : `conditional_promo:${promoType}`)
      }
      if (confidence < 0.6) reviewReasons.push('confidence_below_0.6')
      if (price === null) reviewReasons.push('price_null')

      let previousPrice = null
      let changePct = null
      if (price !== null && !reviewReasons.includes('confidence_below_0.6')) {
        const previous = db
          .prepare(
            `SELECT price FROM price_observations
             WHERE item_key = ? AND platform = ? AND COALESCE(address_tag, '') = COALESCE(?, '')
               AND channel = ? AND COALESCE(spec, '') = COALESCE(?, '') AND currency = 'CNY'
               AND captured_at < ? AND price IS NOT NULL AND needs_review = 0
             ORDER BY captured_at DESC, id DESC LIMIT 1`,
          )
          .get(itemKey, platform, addressTag || null, channel, spec || null, capturedAt)
        if (previous) {
          previousPrice = previous.price
          changePct = round(Math.abs(price - previous.price) / previous.price, 4)
          if (changePct >= 0.15) reviewReasons.push('price_change_ge_15pct')
        }
      }
      let needsReview = Boolean(payload.needsReview ?? payload.needs_review ?? false) || reviewReasons.length > 0
      if (payload.needsReview === true || payload.needs_review === true) reviewReasons.push('manual_flag')
      if (payload.priceKind && payload.priceKind !== 'current' && !nonStandardPrice) {
        price = null
        priceMin = null
        priceMax = null
      }
      if (reviewReasons.length > 0) needsReview = true

      const result = db
        .prepare(
          `INSERT INTO price_observations
           (item_key, raw_title, platform, source_type, channel, address_tag, spec, unit, price, original_price,
            promo_type, price_min, price_max, currency, captured_at, expires_at, confidence, needs_review,
            source_url, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CNY', ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          itemKey,
          rawTitle || null,
          platform,
          sourceType,
          channel,
          addressTag || null,
          spec || null,
          unit || null,
          price,
          originalPrice,
          promoType,
          priceMin,
          priceMax,
          capturedAt,
          expiresAt,
          confidence,
          needsReview ? 1 : 0,
          sourceUrl || null,
          note || null,
        )
      const observation = observationView(
        db.prepare('SELECT * FROM price_observations WHERE id = ?').get(Number(result.lastInsertRowid)),
        nowMs,
      )
      return {
        ok: true,
        action: 'price_memory_add',
        summary: needsReview
          ? `已追加 ${observation.itemKey} 的观测，但标记 needs_review（${reviewReasons.join('、') || '人工标记'}），不会直接当当前价。`
          : `已追加 ${observation.itemKey} 的参考价 ${priceRangeText(observation)}（${observation.platform}），旧观测未改写。`,
        data: {
          observation,
          viaAlias,
          previousPrice,
          priceChangePct: changePct,
          reviewReasons,
          category,
          ttlHours: TTL_HOURS[category],
          appended: true,
        },
        notice: PRICE_NOTICE,
      }
    })
  }

  query(payload) {
    const nowDate = this.#now()
    const nowMs = nowDate.getTime()
    return this.#withDb((db) => {
      const { itemKey, viaAlias } = resolveItemKey(payload, db)
      const platform = payload.platform === undefined || payload.platform === null || payload.platform === ''
        ? null
        : normalizePlatform(payload.platform)
      const requestedChannel = payload.channel ? normalizeChannel(payload.channel) : null
      const addressTag = optionalText(payload.addressTag ?? payload.address_tag, 'addressTag', { max: 30 })
      const specFilter = payload.spec ? normalizeItemPart(payload.spec) : null
      let includeDingdong = Boolean(addressTag) && ['morning', 'night'].includes(requestedChannel)
      if (platform === 'dingdong') {
        if (!addressTag) throw new StewardError('ADDRESS_REQUIRED', '查询叮咚价必须带 addressTag（如 家/公司），不能混地址')
        if (!['morning', 'night'].includes(requestedChannel)) {
          throw new StewardError('CHANNEL_REQUIRED', '查询叮咚价必须带 channel=morning 或 night')
        }
        includeDingdong = true
      }
      // 缓存键包含上下文：普通查询不能因为一条较新的促销价或带地址标签的记录
      // 就把它当成默认常价。非叮咚默认取 channel=normal、address_tag 为空；
      // 调用方显式给的 channel / addressTag 仍按原值过滤。
      const channelFilter = requestedChannel ?? (includeDingdong ? null : 'normal')
      const where = ['item_key = ?']
      const params = [itemKey]
      if (platform) {
        where.push('platform = ?')
        params.push(platform)
      }
      if (addressTag) {
        where.push('address_tag = ?')
        params.push(addressTag)
      }
      if (channelFilter) {
        where.push('channel = ?')
        params.push(channelFilter)
      }
      if (specFilter) {
        where.push('spec = ?')
        params.push(specFilter)
      }
      if (!includeDingdong) {
        where.push("platform <> 'dingdong'")
        if (!addressTag) where.push('address_tag IS NULL')
      }
      const rows = db
        .prepare(
          `SELECT * FROM price_observations WHERE ${where.join(' AND ')}
           ORDER BY captured_at DESC, id DESC`,
        )
        .all(...params)
        .map((row) => observationView(row, nowMs))
      const valid = rows.filter((row) => !row.isExpired && !row.needsReview && row.price !== null && row.confidence >= 0.6)
      const unexpiredReview = rows.filter((row) => !row.isExpired && row.needsReview)
      const expired = rows.filter((row) => row.isExpired)
      let status = 'missing'
      let nextAction = 'search_or_ocr'
      let observation = null
      if (valid.length > 0) {
        status = 'cached'
        nextAction = 'use_local'
        observation = valid[0]
      } else if (unexpiredReview.length > 0) {
        status = 'review_required'
        nextAction = 'manual_review'
      } else if (expired.length > 0) {
        status = 'expired'
      }
      const cached = status === 'cached'
      const preferenceData = this.preferences.load()
      const preference = preferenceData.items.find((item) => item.item_key === itemKey) ?? null
      const latestExpired = expired[0] ?? null
      return {
        ok: true,
        action: 'price_memory_query',
        summary: cached
          ? `本地命中 ${itemKey} 的未过期参考价 ${priceRangeText(observation)}（${observation.platform}），不触发搜索/OCR。`
          : status === 'review_required'
            ? `${itemKey} 有未过期的待复核记录，暂不作为当前价；先人工复核。`
            : status === 'expired'
              ? `${itemKey} 只有过期记录，仅作历史参考；需要搜索或 OCR 补新价。`
              : `${itemKey} 本地没有可用价格；需要搜索或 OCR。`,
        data: {
          status,
          cached,
          nextAction,
          itemKey,
          viaAlias,
          checkedAt: nowDate.toISOString(),
          observation,
          conclusion: cached
            ? `本地参考价 ${priceRangeText(observation)}${observation.unit ? `/${observation.unit}` : ''}；非实时结算价。`
            : null,
          validCount: valid.length,
          pendingReviewCount: unexpiredReview.length,
          expiredCount: expired.length,
          latestExpired,
          reviewCandidates: status === 'review_required' ? unexpiredReview.slice(0, 5) : [],
          preference: preference
            ? { ...preference, draft: preferenceData.status === 'draft' || preferenceData.status === 'missing' }
            : null,
          preferenceStatus: preferenceData.status,
          filters: { platform, addressTag: addressTag || null, channel: channelFilter, spec: specFilter },
        },
        notice: PRICE_NOTICE,
      }
    })
  }

  history(payload) {
    const nowMs = this.#now().getTime()
    return this.#withDb((db) => {
      const { itemKey } = resolveItemKey(payload, db)
      const where = ['item_key = ?']
      const params = [itemKey]
      if (payload.platform) {
        where.push('platform = ?')
        params.push(normalizePlatform(payload.platform))
      }
      if (payload.channel) {
        where.push('channel = ?')
        params.push(normalizeChannel(payload.channel))
      }
      const addressTag = optionalText(payload.addressTag ?? payload.address_tag, 'addressTag', { max: 30 })
      if (addressTag) {
        where.push('address_tag = ?')
        params.push(addressTag)
      }
      const limit = Math.max(1, Math.min(200, Number.parseInt(payload.limit ?? 50, 10) || 50))
      const rows = db
        .prepare(
          `SELECT * FROM price_observations WHERE ${where.join(' AND ')}
           ORDER BY captured_at DESC, id DESC LIMIT ?`,
        )
        .all(...params, limit)
        .map((row) => observationView(row, nowMs))
      return {
        ok: true,
        action: 'price_memory_history',
        summary: `${itemKey} 共有 ${rows.length} 条观测（追加保留）；有效缓存候选 ${rows.filter((row) => !row.isExpired && !row.needsReview && row.price !== null).length} 条。`,
        data: {
          itemKey,
          items: rows,
          totalReturned: rows.length,
          expiredCount: rows.filter((row) => row.isExpired).length,
          needsReviewCount: rows.filter((row) => row.needsReview).length,
        },
        notice: PRICE_NOTICE,
      }
    })
  }

  aliasAdd(payload) {
    return this.#withDb((db) => {
      const alias = normalizeAlias(requireText(payload.alias, 'alias', { max: 120 }))
      if (!alias || alias.includes('|')) throw new StewardError('INVALID_ALIAS', 'alias 不能为空或包含 |；只用于可读别名')
      const targetRaw = requireText(payload.targetKey ?? payload.itemKey ?? payload.item_key, 'targetKey', { max: 160 })
      const targetKey = canonicalizeItemKey(targetRaw)
      db.prepare(
        `INSERT INTO item_aliases (alias, item_key) VALUES (?, ?)
         ON CONFLICT(alias) DO UPDATE SET item_key = excluded.item_key`,
      ).run(alias, targetKey)
      return {
        ok: true,
        action: 'price_memory_alias_add',
        summary: `别名「${alias}」→ ${targetKey} 已登记。`,
        data: { alias, itemKey: targetKey },
        notice: PRICE_NOTICE,
      }
    })
  }

  preferenceGet(payload) {
    return this.#withDb((db) => {
      const { itemKey } = resolveItemKey(payload, db)
      const result = this.preferences.get(itemKey)
      return {
        ok: true,
        action: 'preference_get',
        summary: result.entry
          ? `已读取 ${itemKey} 的购买偏好（${result.status === 'draft' ? '草稿，不可当已确认偏好' : result.status}）。`
          : `${itemKey} 暂无购买偏好记录。`,
        data: {
          itemKey,
          preference: result.entry,
          draft: result.status === 'draft',
          status: result.status,
          file: result.path,
        },
        notice: PRICE_NOTICE,
      }
    })
  }

  preferenceList() {
    const data = this.preferences.load()
    return {
      ok: true,
      action: 'preference_list',
      summary: `购买偏好文件 ${data.exists ? `共 ${data.items.length} 项（${data.status}）` : '尚未创建'}。`,
      data: {
        file: data.path,
        exists: data.exists,
        schemaVersion: data.schemaVersion,
        status: data.status,
        updated_at: data.updated_at,
        note: data.note,
        items: data.items,
      },
      notice: PRICE_NOTICE,
    }
  }
}
