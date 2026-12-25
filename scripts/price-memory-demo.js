import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PriceMemory } from '../src/price-memory.js'

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
// 演示只写临时目录，不碰仓库或用户真实账本。
const demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-home-steward-demo-'))
const dbFile = path.join(demoDir, 'price_db.sqlite')
const preferencesFile = path.join(demoDir, 'purchase_preferences.json')
const nowIso = '2026-12-23T23:00:00+08:00'

fs.mkdirSync(demoDir, { recursive: true })
for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(`${dbFile}${suffix}`, { force: true })
}

const memory = new PriceMemory({ dbFile, preferencesFile, now: () => new Date(nowIso) })
const init = memory.dispatch('price_memory_init')
assert.equal(init.data.observations, 0)

const demoHistory = [
  { capturedAt: '2026-12-20T23:00:00+08:00', price: 32.9 },
  { capturedAt: '2026-12-21T23:00:00+08:00', price: 30.9 },
  { capturedAt: '2026-12-22T23:00:00+08:00', price: 29.9 },
]
const appended = []
for (const row of demoHistory) {
  const result = memory.dispatch('price_memory_add', {
    itemName: '仓鼠粮',
    variant: '侏儒',
    spec: '500g',
    rawTitle: '演示历史价（非真实报价）',
    platform: 'jd',
    sourceType: 'manual',
    channel: 'normal',
    unit: '袋',
    price: row.price,
    category: 'packaged',
    capturedAt: row.capturedAt,
    confidence: 1,
    note: '仅用于离线演示价格记忆、TTL 与追加逻辑，不是实际搜索、录屏或成交价。',
  })
  assert.equal(result.data.appended, true)
  assert.equal(result.data.observation.needsReview, false)
  appended.push(result.data.observation)
}
assert.equal(memory.dispatch('price_memory_history', { itemName: '仓鼠粮 侏儒 500g' }).data.items.length, 3)

const firstQuery = memory.dispatch('price_memory_query', { itemName: '仓鼠粮 侏儒 500g', platform: 'jd' })
assert.equal(firstQuery.data.status, 'cached')
assert.equal(firstQuery.data.observation.price, 29.9)
assert.equal(firstQuery.data.pendingReviewCount, 0)
memory.dispatch('price_memory_alias_add', { alias: '侏儒粮 500g', targetKey: '仓鼠粮|侏儒|500g' })
const secondQuery = memory.dispatch('price_memory_query', { itemKey: '侏儒粮 500g', platform: 'jd' })
assert.equal(secondQuery.data.status, 'cached')
assert.equal(secondQuery.data.cached, true)
assert.equal(secondQuery.data.viaAlias, true)
assert.equal(secondQuery.data.observation.price, 29.9)
const genericQuery = memory.dispatch('price_memory_query', { itemName: '仓鼠粮', platform: 'jd' })
assert.equal(genericQuery.data.status, 'missing')
assert.equal(genericQuery.data.cached, false)

const report = {
  demoOnly: true,
  generatedAt: nowIso,
  warning: '三条价格是人为演示数据，不是实际查询结果或真实历史成交价。',
  dbFile: path.relative(projectRoot, dbFile).replaceAll('\\', '/'),
  preferencesFile: path.relative(projectRoot, preferencesFile).replaceAll('\\', '/'),
  preferencesStatus: init.data.preferencesStatus,
  appended: appended.map((row) => ({
    id: row.id,
    itemKey: row.itemKey,
    platform: row.platform,
    price: row.price,
    unit: row.unit,
    capturedAt: row.capturedAt,
    expiresAt: row.expiresAt,
    ttlHours: row.ttlHours,
    needsReview: row.needsReview,
  })),
  firstQuery: firstQuery.data,
  secondQuery: secondQuery.data,
  genericNameQuery: genericQuery.data,
}
const reportFile = path.join(demoDir, 'price-demo-result.json')
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n', 'utf8')

console.log('仓鼠粮 · 本地价格记忆演示（全是演示历史价，不是实时报价）')
for (const row of appended) {
  console.log(`- ${row.capturedAt}: ¥${row.price.toFixed(2)}/${row.unit}，TTL=${row.ttlHours}h，需复核=${row.needsReview}`)
}
console.log(`首次查询：status=${firstQuery.data.status}, cached=${firstQuery.data.cached}, price=¥${firstQuery.data.observation.price}, next=${firstQuery.data.nextAction}`)
console.log(`再次查询（别名）：status=${secondQuery.data.status}, cached=${secondQuery.data.cached}, viaAlias=${secondQuery.data.viaAlias}, price=¥${secondQuery.data.observation.price}`)
console.log(`只写通用名“仓鼠粮”不猜规格：status=${genericQuery.data.status}, cached=${genericQuery.data.cached}, next=${genericQuery.data.nextAction}`)
console.log(`演示库：${dbFile}`)
console.log(`演示回执：${reportFile}`)
