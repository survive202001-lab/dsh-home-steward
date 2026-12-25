import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PriceMemory } from '../src/price-memory.js'
import { HomeSteward } from '../src/steward.js'
import { runCli } from '../src/cli.js'
import * as plugin from '../lib/index.js'

function setup(now = '2026-12-23T23:00:00+08:00') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-steward-price-'))
  const dbFile = path.join(dir, 'data', 'price_db.sqlite')
  const preferencesFile = path.join(dir, 'data', 'purchase_preferences.json')
  let current = new Date(now)
  const memory = new PriceMemory({ dbFile, preferencesFile, now: () => new Date(current) })
  return {
    dir,
    dbFile,
    preferencesFile,
    memory,
    setNow: (value) => {
      current = new Date(value)
    },
    writePreferences: (items, extra = {}) => {
      fs.mkdirSync(path.dirname(preferencesFile), { recursive: true })
      fs.writeFileSync(
        preferencesFile,
        JSON.stringify({ schemaVersion: 1, status: 'draft', updated_at: '2026-12-23', note: '测试草稿', items, ...extra }, null, 2),
        'utf8',
      )
    },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
  }
}

test('价格库初始化：SQLite 两表、索引与偏好文件状态', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const init = h.memory.dispatch('price_memory_init')
  assert.equal(init.data.schemaVersion, 1)
  assert.equal(init.data.observations, 0)
  assert.equal(init.data.preferencesExists, false)
  assert.equal(fs.existsSync(h.dbFile), true)
  const db = new DatabaseSync(h.dbFile)
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name)
  assert.deepEqual(tables, ['item_aliases', 'price_observations'])
  const columns = new Set(db.prepare('PRAGMA table_info(price_observations)').all().map((row) => row.name))
  for (const name of [
    'item_key', 'raw_title', 'platform', 'source_type', 'channel', 'address_tag', 'spec', 'unit',
    'price', 'original_price', 'promo_type', 'price_min', 'price_max', 'currency', 'captured_at',
    'expires_at', 'confidence', 'needs_review', 'source_url', 'note',
  ]) {
    assert.equal(columns.has(name), true, `缺列 ${name}`)
  }
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_price_lookup'").all()
  assert.equal(indexes.length, 1)

  h.writePreferences([{ item_key: '仓鼠粮|侏儒|500g', preferred_platforms: ['jd'] }])
  const again = h.memory.dispatch('price_memory_init')
  assert.equal(again.data.preferencesExists, true)
  assert.equal(again.data.preferencesStatus, 'draft')
  assert.equal(again.data.preferencesCount, 1)
  db.close()
})

test('追加三条历史价、旧值保留、查询命中缓存且不混淆通用名称', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const rows = [
    ['2026-12-20T23:00:00+08:00', 32.9],
    ['2026-12-21T23:00:00+08:00', 30.9],
    ['2026-12-22T23:00:00+08:00', 29.9],
  ]
  for (const [capturedAt, price] of rows) {
    const result = h.memory.dispatch('price_memory_add', {
      itemName: '仓鼠粮',
      variant: '侏儒',
      spec: '500g',
      rawTitle: '演示历史价（非实时）',
      platform: 'jd',
      unit: '袋',
      price,
      category: 'packaged',
      capturedAt,
    })
    assert.equal(result.data.appended, true)
    assert.equal(result.data.observation.needsReview, false)
    assert.equal(result.data.observation.ttlHours, 336)
    assert.deepEqual(result.data.reviewReasons, [])
  }
  const history = h.memory.dispatch('price_memory_history', { itemName: '仓鼠粮 侏儒 500g' })
  assert.deepEqual(history.data.items.map((row) => row.price), [29.9, 30.9, 32.9])
  assert.equal(new Set(history.data.items.map((row) => row.id)).size, 3)

  const hit = h.memory.dispatch('price_memory_query', { itemName: '仓鼠粮 侏儒 500g', platform: 'jd' })
  assert.equal(hit.data.status, 'cached')
  assert.equal(hit.data.cached, true)
  assert.equal(hit.data.nextAction, 'use_local')
  assert.equal(hit.data.observation.price, 29.9)
  assert.equal(hit.data.validCount, 3)
  assert.equal(hit.data.pendingReviewCount, 0)
  assert.match(hit.data.conclusion, /29\.90/)
  assert.match(hit.data.conclusion, /非实时结算价/)

  const generic = h.memory.dispatch('price_memory_query', { itemName: '仓鼠粮', platform: 'jd' })
  assert.equal(generic.data.status, 'missing')
  assert.equal(generic.data.cached, false)
  assert.equal(generic.data.nextAction, 'search_or_ocr')

  const alias = h.memory.dispatch('price_memory_alias_add', { alias: '侏儒粮 500g', targetKey: '仓鼠粮|侏儒|500g' })
  assert.equal(alias.data.itemKey, '仓鼠粮|侏儒|500g')
  const byAlias = h.memory.dispatch('price_memory_query', { itemKey: '侏儒粮 500g', platform: 'jd' })
  assert.equal(byAlias.data.status, 'cached')
  assert.equal(byAlias.data.viaAlias, true)
  assert.equal(byAlias.data.observation.price, 29.9)
})

test('TTL：生鲜 24h、包装 14 天、日用品 30 天；到期只作历史', (t) => {
  const h = setup('2026-12-23T10:00:00+08:00')
  t.after(h.cleanup)
  const fresh = h.memory.dispatch('price_memory_add', {
    itemName: '鲜鸡蛋', spec: '500g', platform: 'jd', price: 12.5, category: 'fresh',
  }).data.observation
  assert.equal(fresh.ttlHours, 24)
  assert.equal(fresh.expiresAt, '2026-12-24T02:00:00.000Z')
  const packaged = h.memory.dispatch('price_memory_add', {
    itemName: '大米', spec: '5kg', platform: 'jd', price: 49.9, category: 'packaged',
  }).data.observation
  assert.equal(packaged.ttlHours, 14 * 24)
  const household = h.memory.dispatch('price_memory_add', {
    itemName: '卷纸', spec: '10卷', platform: 'jd', price: 19.9, category: 'household',
  }).data.observation
  assert.equal(household.ttlHours, 30 * 24)
  assert.throws(
    () => h.memory.dispatch('price_memory_add', { itemName: '白菜', platform: 'jd', price: 3, category: 'unknown' }),
    /category 只支持/,
  )

  h.setNow('2026-12-24T09:59:59+08:00')
  assert.equal(h.memory.dispatch('price_memory_query', { itemName: '鲜鸡蛋 500g', platform: 'jd' }).data.status, 'cached')
  h.setNow('2026-12-24T10:00:00+08:00')
  const expired = h.memory.dispatch('price_memory_query', { itemName: '鲜鸡蛋 500g', platform: 'jd' }).data
  assert.equal(expired.status, 'expired')
  assert.equal(expired.cached, false)
  assert.equal(expired.observation, null)
  assert.equal(expired.nextAction, 'search_or_ocr')
  assert.equal(expired.latestExpired.price, 12.5)
  assert.equal(expired.latestExpired.isExpired, true)
  assert.equal(expired.expiredCount, 1)
  const history = h.memory.dispatch('price_memory_history', { itemName: '鲜鸡蛋 500g' }).data
  assert.equal(history.items.length, 1)
  assert.equal(history.expiredCount, 1)
})

test('叮咚必须带地址和早/夜市时段，查询不跨地址混价', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const base = { itemName: '番茄', spec: '500g', platform: 'dingdong', price: 6.8, unit: '份' }
  assert.throws(() => h.memory.dispatch('price_memory_add', base), (error) => error.code === 'ADDRESS_REQUIRED')
  assert.throws(
    () => h.memory.dispatch('price_memory_add', { ...base, addressTag: '家' }),
    (error) => error.code === 'CHANNEL_REQUIRED',
  )
  const added = h.memory.dispatch('price_memory_add', { ...base, addressTag: '家', channel: 'night' }).data.observation
  assert.equal(added.platform, 'dingdong')
  assert.equal(added.addressTag, '家')
  assert.equal(added.channel, 'night')
  assert.equal(added.needsReview, false)
  assert.throws(
    () => h.memory.dispatch('price_memory_query', { itemName: '番茄 500g', platform: 'dingdong', channel: 'night' }),
    (error) => error.code === 'ADDRESS_REQUIRED',
  )
  assert.throws(
    () => h.memory.dispatch('price_memory_query', { itemName: '番茄 500g', platform: 'dingdong', addressTag: '家' }),
    (error) => error.code === 'CHANNEL_REQUIRED',
  )
  const hit = h.memory.dispatch('price_memory_query', {
    itemName: '番茄 500g', platform: 'dingdong', addressTag: '家', channel: 'night',
  }).data
  assert.equal(hit.status, 'cached')
  assert.equal(hit.observation.price, 6.8)
  const noContext = h.memory.dispatch('price_memory_query', { itemName: '番茄 500g' }).data
  assert.equal(noContext.status, 'missing')
  assert.equal(noContext.cached, false)

  h.memory.dispatch('price_memory_add', {
    itemName: '番茄', spec: '500g', platform: 'jd', price: 7.5, unit: '份', channel: 'normal',
  })
  const jd = h.memory.dispatch('price_memory_query', { itemName: '番茄 500g' }).data
  assert.equal(jd.status, 'cached')
  assert.equal(jd.observation.platform, 'jd')
  assert.equal(jd.observation.price, 7.5)
})

test('低至/条件价/低置信度不入当前价；涨幅≥15%进复核，旧有效价仍可命中', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const low = h.memory.dispatch('price_memory_add', {
    itemName: '仓鼠粮', variant: '侏儒', spec: '500g', platform: 'jd', unit: '袋', price: 9.9,
    rawTitle: '仓鼠粮 500g 低至 9.9 元', capturedAt: '2026-12-23T20:00:00+08:00',
  }).data
  assert.equal(low.observation.price, null)
  assert.equal(low.observation.priceMin, null)
  assert.equal(low.observation.needsReview, true)
  assert.ok(low.reviewReasons.some((reason) => reason.startsWith('non_standard_marker:')))
  const blocked = h.memory.dispatch('price_memory_query', { itemName: '仓鼠粮 侏儒 500g', platform: 'jd' }).data
  assert.equal(blocked.status, 'review_required')
  assert.equal(blocked.cached, false)
  assert.equal(blocked.observation, null)
  assert.equal(blocked.nextAction, 'manual_review')
  assert.equal(blocked.reviewCandidates.length, 1)

  const member = h.memory.dispatch('price_memory_add', {
    itemName: '纯牛奶', spec: '1L', platform: 'jd', unit: '瓶', price: 19.9, promoType: 'member',
  }).data
  assert.equal(member.observation.price, null)
  assert.equal(member.observation.promoType, 'member')
  assert.equal(member.observation.needsReview, true)
  assert.ok(member.reviewReasons.includes('conditional_promo:member'))

  const lowConfidence = h.memory.dispatch('price_memory_add', {
    itemName: '鸡胸肉', spec: '500g', platform: 'search', sourceType: 'serp', unit: '份', price: 15.9, confidence: 0.5,
  }).data
  assert.equal(lowConfidence.observation.price, 15.9)
  assert.equal(lowConfidence.observation.needsReview, true)
  assert.ok(lowConfidence.reviewReasons.includes('confidence_below_0.6'))
  const lowQuery = h.memory.dispatch('price_memory_query', { itemName: '鸡胸肉 500g', platform: 'search' }).data
  assert.equal(lowQuery.status, 'review_required')

  h.memory.dispatch('price_memory_add', {
    itemName: '大米', spec: '5kg', platform: 'jd', price: 50, capturedAt: '2026-12-21T20:00:00+08:00',
  })
  const jump = h.memory.dispatch('price_memory_add', {
    itemName: '大米', spec: '5kg', platform: 'jd', price: 60, capturedAt: '2026-12-22T20:00:00+08:00',
  }).data
  assert.equal(jump.priceChangePct, 0.2)
  assert.equal(jump.observation.needsReview, true)
  assert.ok(jump.reviewReasons.includes('price_change_ge_15pct'))
  const rice = h.memory.dispatch('price_memory_query', { itemName: '大米 5kg', platform: 'jd' }).data
  assert.equal(rice.status, 'cached')
  assert.equal(rice.observation.price, 50)
  assert.equal(rice.pendingReviewCount, 1)
})

test('购买偏好只读、草稿标记与隐私字段拒绝', (t) => {
  const h = setup()
  t.after(h.cleanup)
  h.writePreferences([
    {
      item_key: '仓鼠粮|侏儒|500g',
      preferred_platforms: ['jd'],
      avoid_platforms: [],
      preferred_brands: [],
      avoid_ingredients: [],
      max_unit_price: 40,
      target_unit: '500g',
      bulk_ok: true,
      preferred_spec: '1kg',
      channel_preference: 'any',
      note: '草稿待确认',
      updated_at: '2026-12-23',
    },
    { item_key: '鲜鸡蛋|500g', preferred_platforms: ['dingdong', 'jd'], channel_preference: 'morning' },
  ])
  const one = h.memory.dispatch('preference_get', { itemName: '仓鼠粮 侏儒 500g' }).data
  assert.equal(one.draft, true)
  assert.equal(one.status, 'draft')
  assert.equal(one.preference.max_unit_price, 40)
  assert.equal(one.preference.item_key, '仓鼠粮|侏儒|500g')
  const all = h.memory.dispatch('preference_list').data
  assert.equal(all.items.length, 2)
  assert.equal(all.status, 'draft')
  const missing = h.memory.dispatch('preference_get', { itemName: '不存在的商品' }).data
  assert.equal(missing.preference, null)

  h.writePreferences([{ item_key: '仓鼠粮|侏儒|500g', phone: '13800000000' }])
  assert.throws(() => h.memory.dispatch('preference_list'), (error) => error.code === 'PRIVACY_FIELD')
  assert.throws(
    () => h.memory.dispatch('price_memory_add', { itemName: '番茄', platform: 'jd', price: 5, account: 'secret' }),
    (error) => error.code === 'PRIVACY_FIELD',
  )
})

test('HomeSteward、DSH 工具枚举与 CLI 接入价格记忆动作', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-steward-price-integration-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dbFile = path.join(dir, 'price_db.sqlite')
  const preferencesFile = path.join(dir, 'purchase_preferences.json')
  const now = () => new Date('2026-12-23T23:00:00+08:00')
  const steward = new HomeSteward({
    dataFile: path.join(dir, 'state.json'),
    priceDbFile: dbFile,
    preferencesFile,
    now,
  })
  const init = steward.dispatch('price_memory_init')
  assert.equal(init.ok, true)
  const added = steward.dispatch('price_memory_add', {
    itemName: '仓鼠粮', variant: '侏儒', spec: '500g', platform: 'jd', price: 29.9, unit: '袋',
    capturedAt: '2026-12-22T23:00:00+08:00',
  })
  assert.equal(added.action, 'price_memory_add')
  assert.equal(added.data.observation.price, 29.9)
  const hit = steward.dispatch('price_memory_query', { itemName: '仓鼠粮 侏儒 500g', platform: 'jd' })
  assert.equal(hit.data.cached, true)
  assert.equal(hit.data.observation.price, 29.9)

  let registered = null
  const ctx = { tools: { register(definition) { registered = definition } } }
  plugin.apply(ctx, { createSteward: () => new HomeSteward({ dataFile: path.join(dir, 'state.json'), priceDbFile: dbFile, preferencesFile, now }) })
  for (const action of ['price_memory_init', 'price_memory_add', 'price_memory_query', 'price_memory_history', 'price_memory_alias_add', 'preference_get', 'preference_list']) {
    assert.ok(registered.parameters.action.enum.includes(action), `工具缺动作 ${action}`)
  }
  const throughTool = await registered.execute({ action: 'price_memory_query', payload: { itemName: '仓鼠粮 侏儒 500g', platform: 'jd' } }, { signal: { aborted: false } })
  assert.equal(throughTool.data.cached, true)
  assert.equal(throughTool.data.observation.price, 29.9)

  const run = (args) => {
    let stdout = ''
    let stderr = ''
    const status = runCli(args, { stdout: { write: (text) => { stdout += text } }, stderr: { write: (text) => { stderr += text } } })
    return { status, stdout, stderr }
  }
  const help = run(['--help'])
  assert.equal(help.status, 0)
  assert.match(help.stdout, /price_memory_query/)
  const cliQuery = run([
    'price_memory_query',
    '{"itemName":"仓鼠粮 侏儒 500g","platform":"jd"}',
    '--price-db', dbFile,
    '--preferences', preferencesFile,
    '--now', '2026-12-23T23:00:00+08:00',
  ])
  assert.equal(cliQuery.status, 0, cliQuery.stderr)
  assert.equal(JSON.parse(cliQuery.stdout).data.observation.price, 29.9)
})

test('查询默认只取 normal 且无地址标签的缓存，不把促销价或地址价混进常价', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const base = { itemName: '仓鼠粮', variant: '侏儒', spec: '500g', platform: 'jd', unit: '袋' }
  h.memory.dispatch('price_memory_add', {
    ...base,
    price: 29.9,
    channel: 'normal',
    capturedAt: '2026-12-22T20:00:00+08:00',
  })
  h.memory.dispatch('price_memory_add', {
    ...base,
    price: 25,
    channel: 'promo',
    promoType: 'discount',
    capturedAt: '2026-12-23T21:00:00+08:00',
  })
  h.memory.dispatch('price_memory_add', {
    ...base,
    price: 31,
    channel: 'normal',
    addressTag: '家',
    capturedAt: '2026-12-23T22:00:00+08:00',
  })

  const normal = h.memory.dispatch('price_memory_query', { itemName: '仓鼠粮 侏儒 500g', platform: 'jd' }).data
  assert.equal(normal.status, 'cached')
  assert.equal(normal.observation.price, 29.9)
  assert.equal(normal.filters.channel, 'normal')
  assert.equal(normal.filters.addressTag, null)

  const promo = h.memory.dispatch('price_memory_query', {
    itemName: '仓鼠粮 侏儒 500g', platform: 'jd', channel: 'promo',
  }).data
  assert.equal(promo.observation.price, 25)
  const home = h.memory.dispatch('price_memory_query', {
    itemName: '仓鼠粮 侏儒 500g', platform: 'jd', addressTag: '家',
  }).data
  assert.equal(home.observation.price, 31)
})

test('未来 schema 版本拒绝打开，不降级或覆盖既有库', (t) => {
  const h = setup()
  t.after(h.cleanup)
  h.memory.dispatch('price_memory_init')
  let raw = new DatabaseSync(h.dbFile)
  raw.exec('PRAGMA user_version = 99;')
  raw.close()

  assert.throws(
    () => h.memory.dispatch('price_memory_init'),
    (error) => error.code === 'PRICE_DB_VERSION' && /99/.test(error.message) && /1/.test(error.message),
  )
  raw = new DatabaseSync(h.dbFile)
  assert.equal(Number(raw.prepare('PRAGMA user_version').get().user_version), 99)
  raw.close()
})

test('偏好确认状态必须显式；未知、缺失或裸数组都不冒充 confirmed', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const item = { item_key: '鲜鸡蛋', preferred_platforms: ['dingdong'] }
  h.writePreferences([item], { status: 'typo' })
  assert.throws(
    () => h.memory.dispatch('preference_list'),
    (error) => error.code === 'PREFERENCES_CORRUPT' && /status/.test(error.message),
  )

  fs.writeFileSync(h.preferencesFile, JSON.stringify({ schemaVersion: 1, items: [item] }), 'utf8')
  assert.throws(() => h.memory.dispatch('preference_list'), (error) => error.code === 'PREFERENCES_CORRUPT')

  fs.writeFileSync(h.preferencesFile, JSON.stringify([item]), 'utf8')
  assert.equal(h.memory.dispatch('preference_list').data.status, 'draft')

  h.writePreferences([item], { status: 'confirmed' })
  assert.equal(h.memory.dispatch('preference_list').data.status, 'confirmed')
})
