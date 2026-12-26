import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HomeSteward } from '../src/steward.js'
import { formatYuan, parseYuanToCents, StewardError } from '../src/money.js'

function setup(now = '2026-12-23T10:00:00+08:00') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-steward-'))
  const dataFile = path.join(dir, 'data', 'home-steward.json')
  let current = new Date(now)
  const steward = new HomeSteward({ dataFile, now: () => new Date(current) })
  return {
    dir,
    dataFile,
    steward,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
    setNow: (value) => {
      current = new Date(value)
    },
  }
}

test('金额以分为单位精确解析与格式化', () => {
  assert.equal(parseYuanToCents('0.10'), 10)
  assert.equal(parseYuanToCents('23.5'), 2350)
  assert.equal(parseYuanToCents('¥80'), 8000)
  assert.equal(parseYuanToCents(0.29), 29)
  assert.equal(parseYuanToCents('0', '预算', { allowZero: true }), 0)
  assert.equal(formatYuan(10 + 20 + 2350), '¥23.80')
  assert.equal(formatYuan(-865), '-¥8.65')
  for (const bad of ['1.234', '-1', 'abc', '', '1,000']) {
    assert.throws(() => parseYuanToCents(bad), StewardError)
  }
  assert.throws(() => parseYuanToCents(0), StewardError)
})

test('月预算、支出、退款、超支与分类统计', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const set = h.steward.dispatch('budget_set', { totalYuan: '80', month: '2026-12' })
  assert.equal(set.data.budget.totalCents, 8000)
  h.steward.dispatch('expense_add', { amountYuan: '23.50', category: '买菜', note: '晚市' })
  h.steward.dispatch('expense_add', { amountYuan: 10.15, category: '日用品' })
  const refund = h.steward.dispatch('refund_add', { amountYuan: '5.00', category: '买菜' })
  assert.equal(refund.data.budget.spentCents, 2865)
  assert.equal(refund.data.budget.remainingCents, 5135)
  assert.equal(refund.data.budget.remainingText, '¥51.35')
  assert.equal(refund.data.budget.overBudget, false)
  assert.deepEqual(
    refund.data.budget.categories.map((item) => [item.category, item.amountCents]),
    [
      ['买菜', 1850],
      ['日用品', 1015],
    ],
  )
  const over = h.steward.dispatch('expense_add', { amountYuan: 60, category: '其他' })
  assert.equal(over.data.budget.overBudget, true)
  assert.equal(over.data.budget.overByCents, 865)
  assert.match(over.summary, /超支 ¥8\.65/)
  const otherMonth = h.steward.dispatch('budget_status', { month: '2027-01' })
  assert.equal(otherMonth.data.budget.spentCents, 0)
  assert.equal(otherMonth.data.budget.budgetSet, false)
})

test('库存合并、批次优先消耗、到期与低库存提醒', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const first = h.steward.dispatch('inventory_add', {
    name: '牛奶',
    quantity: 2,
    unit: '盒',
    expiresAt: '2026-12-24',
    minQuantity: 1,
    location: '冰箱',
  })
  const merged = h.steward.dispatch('inventory_add', {
    name: '牛奶',
    quantity: 1,
    unit: '盒',
    expiresAt: '2026-12-24',
    location: '冰箱',
  })
  assert.equal(merged.data.item.id, first.data.item.id)
  assert.equal(merged.data.item.quantity, 3)
  const later = h.steward.dispatch('inventory_add', {
    name: '牛奶',
    quantity: 1,
    unit: '盒',
    expiresAt: '2026-12-26',
    minQuantity: 1,
    location: '冰箱',
  })
  assert.notEqual(later.data.item.id, first.data.item.id)
  h.steward.dispatch('inventory_add', { name: '鸡蛋', quantity: 1, unit: '个', expiresAt: '2026-12-20' })
  h.steward.dispatch('inventory_add', { name: '酸奶', quantity: 2, unit: '杯', expiresAt: '2026-12-26', minQuantity: 2 })

  const consumed = h.steward.dispatch('inventory_consume', { name: '牛奶', quantity: 3.2, unit: '盒' })
  assert.equal(consumed.data.consumedFrom.length, 2)
  assert.equal(consumed.data.consumedFrom[0].expiresAt, '2026-12-24')
  assert.equal(consumed.data.consumedFrom[0].quantity, 3)
  assert.equal(consumed.data.remainingQuantity, 0.8)

  const reminders = h.steward.dispatch('reminders').data
  assert.deepEqual(reminders.expired.map((item) => item.name), ['鸡蛋'])
  assert.ok(reminders.expiring.some((item) => item.name === '酸奶'))
  assert.ok(reminders.lowStock.some((item) => item.name === '牛奶' && item.quantity === 0.8))
  assert.ok(reminders.lowStock.some((item) => item.name === '酸奶'))

  const active = h.steward.dispatch('inventory_list').data.items
  assert.equal(active.some((item) => item.name === '牛奶' && item.expiresAt === '2026-12-24'), false)
  const all = h.steward.dispatch('inventory_list', { includeZero: true }).data.items
  assert.equal(all.some((item) => item.name === '牛奶' && item.expiresAt === '2026-12-24' && item.quantity === 0), true)
  assert.throws(() => h.steward.dispatch('inventory_consume', { name: '牛奶', quantity: 99, unit: '盒' }), /库存只有/)
})

test('参考价快照保留口径、按平台判定过期并支持回填实付', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const snapshot = h.steward.dispatch('price_add', {
    itemName: '番茄',
    platform: '叮咚',
    addressTag: '家',
    slot: 'morning',
    capturedAt: '2026-12-20T09:00:00+08:00',
    priceMinYuan: 5.9,
    priceMaxYuan: 7.9,
    spec: '500g',
  }).data.snapshot
  assert.equal(snapshot.source, 'manual')
  assert.equal(snapshot.addressTag, '家')
  assert.equal(snapshot.capturedAt, '2026-12-20T01:00:00.000Z')
  assert.equal(snapshot.stale, true)
  assert.equal(snapshot.ageHours, 73)
  const jd = h.steward.dispatch('price_add', {
    itemName: '番茄',
    platform: '京东',
    addressTag: '父母家',
    slot: 'any',
    capturedAt: '2026-12-20T09:00:00+08:00',
    priceMinYuan: 6,
  }).data.snapshot
  assert.equal(jd.stale, false)
  assert.equal(jd.priceMaxCents, jd.priceMinCents)

  const all = h.steward.dispatch('price_list', { itemName: '番茄' }).data
  assert.equal(all.items.length, 2)
  assert.equal(all.staleCount, 1)
  assert.equal(all.items[0].platform, '京东')
  assert.equal(h.steward.dispatch('price_list', { includeStale: false }).data.items.length, 1)

  const backfill = h.steward.dispatch('price_backfill', { id: snapshot.id, actualPriceYuan: 8.5 })
  assert.equal(backfill.data.snapshot.actualPriceCents, 850)
  assert.equal(backfill.data.snapshot.actualOutsideRange, true)
  assert.throws(() => h.steward.dispatch('price_add', { itemName: '白菜', priceMinYuan: 1, source: 'auto' }), /manual/)
  assert.throws(() => h.steward.dispatch('price_add', { itemName: '白菜', platform: '拼多多', priceMinYuan: 1 }), /平台只支持/)
  assert.throws(() => h.steward.dispatch('price_add', { itemName: '白菜', priceMinYuan: 5, priceMaxYuan: 2 }), /不能低于下限/)
})

test('菜谱推荐只按本地未过期库存匹配并列缺料', (t) => {
  const h = setup()
  t.after(h.cleanup)
  h.steward.dispatch('inventory_add', { name: '番茄', quantity: 2, unit: '个', expiresAt: '2026-12-25' })
  h.steward.dispatch('inventory_add', { name: '鸡蛋', quantity: 2, unit: '个', expiresAt: '2026-12-30' })
  h.steward.dispatch('inventory_add', { name: '菠菜', quantity: 1, unit: '把', expiresAt: '2026-12-24', minQuantity: 3 })
  h.steward.dispatch('inventory_add', { name: '过期番茄', quantity: 3, unit: '个', expiresAt: '2026-12-22' })
  const recipe = h.steward.dispatch('recipe_add', {
    title: '番茄炒蛋',
    ingredients: [
      { name: '番茄', quantity: 2, unit: '个' },
      { name: '鸡蛋', quantity: 3, unit: '个' },
      { name: '糖', quantity: 1, unit: '小勺', optional: true },
    ],
    steps: ['番茄切块', '炒蛋后合炒'],
    source: '测试菜谱',
  }).data.recipe
  assert.equal(recipe.source, '测试菜谱')
  h.steward.dispatch('recipe_add', {
    title: '菠菜炒蛋',
    ingredients: [
      { name: '菠菜', quantity: 1, unit: '把' },
      { name: '鸡蛋', quantity: 1, unit: '个' },
    ],
    source: '测试菜谱',
  })
  h.steward.dispatch('recipe_add', {
    title: '过期番茄蛋汤',
    ingredients: [{ name: '过期番茄', quantity: 1, unit: '个' }],
  })
  assert.throws(() => h.steward.dispatch('recipe_add', { title: '番茄炒蛋', ingredients: [] }), /已存在/)

  const first = h.steward.dispatch('recipe_suggest', { limit: 5 }).data.recipes
  const tomatoFirst = first.find((item) => item.title === '番茄炒蛋')
  assert.equal(tomatoFirst.canCook, false)
  assert.equal(tomatoFirst.missingCount, 1)
  assert.equal(tomatoFirst.missing[0].name, '鸡蛋')
  assert.equal(tomatoFirst.missing[0].availableQuantity, 2)
  assert.equal(tomatoFirst.missing[0].shortQuantity, 1)
  assert.equal(tomatoFirst.optionalMissing[0].name, '糖')
  const expiredDish = first.find((item) => item.title === '过期番茄蛋汤')
  assert.equal(expiredDish.matchedRequired, 0)
  assert.equal(expiredDish.missing[0].name, '过期番茄')
  const spinach = first.find((item) => item.title === '菠菜炒蛋')
  assert.equal(spinach.canCook, true)
  assert.deepEqual(spinach.usesExpiring, ['菠菜'])
  assert.equal(first[0].title, '菠菜炒蛋')

  h.steward.dispatch('inventory_add', { name: '鸡蛋', quantity: 1, unit: '个' })
  const later = h.steward.dispatch('recipe_suggest', { limit: 5 }).data.recipes.find((item) => item.title === '番茄炒蛋')
  assert.equal(later.canCook, true)
  assert.equal(later.missingCount, 0)
  assert.equal(later.optionalMissing.length, 1)
})

test('菜谱推荐能匹配带前缀的库存名并换算 g/kg，且不把番茄酱当成番茄', (t) => {
  const h = setup()
  t.after(h.cleanup)
  h.steward.dispatch('inventory_add', {
    name: '原切冷冻去皮鸡胸肉',
    quantity: 1,
    unit: 'kg',
    expiresAt: '2026-12-30',
  })
  h.steward.dispatch('inventory_add', { name: '食用油（喷壶）', quantity: 250, unit: 'mL' })
  h.steward.dispatch('inventory_add', { name: '番茄酱', quantity: 100, unit: 'g', expiresAt: '2026-12-30' })
  h.steward.dispatch('recipe_add', {
    title: '鸡胸肉测试菜',
    ingredients: [
      { name: '鸡胸肉', quantity: 200, unit: 'g' },
      { name: '食用油', quantity: 5, unit: 'mL' },
    ],
    source: '测试菜谱',
  })
  h.steward.dispatch('recipe_add', {
    title: '番茄测试菜',
    ingredients: [{ name: '番茄', quantity: 100, unit: 'g' }],
    source: '测试菜谱',
  })
  const suggestions = h.steward.dispatch('recipe_suggest', { limit: 5 }).data.recipes
  const chicken = suggestions.find((item) => item.title === '鸡胸肉测试菜')
  assert.equal(chicken.canCook, true)
  assert.equal(chicken.missingCount, 0)
  const tomato = suggestions.find((item) => item.title === '番茄测试菜')
  assert.equal(tomato.canCook, false)
  assert.equal(tomato.missing[0].name, '番茄')
  assert.equal(tomato.missing[0].availableQuantity, 0)
})

test('采购清单按时段分组、合并待买、买完可回填库存', (t) => {
  const h = setup()
  t.after(h.cleanup)
  const first = h.steward.dispatch('shopping_add', { name: '番茄', quantity: 2, unit: '个', slot: 'morning' }).data.item
  const merged = h.steward.dispatch('shopping_add', { name: '番茄', quantity: 1, unit: '个', slot: 'morning' }).data.item
  assert.equal(merged.id, first.id)
  assert.equal(merged.quantity, 3)
  h.steward.dispatch('shopping_add', { name: '牛奶', quantity: 2, unit: '盒', slot: 'night' })
  h.steward.dispatch('price_add', { itemName: '番茄', platform: '叮咚', addressTag: '家', slot: 'morning', priceMinYuan: 5.9, priceMaxYuan: 7.9 })
  const list = h.steward.dispatch('shopping_list').data
  assert.equal(list.groups.morning.length, 1)
  assert.equal(list.groups.night.length, 1)
  assert.equal(list.groups.morning[0].referencePrice.priceMinCents, 590)
  const bought = h.steward.dispatch('shopping_set_status', {
    id: first.id,
    status: 'bought',
    actualPriceYuan: 6.8,
    addToInventory: true,
    expiresAt: '2026-12-26',
    minQuantity: 1,
  })
  assert.equal(bought.data.item.status, 'bought')
  assert.equal(bought.data.item.actualPriceCents, 680)
  assert.equal(bought.data.addedInventory.quantity, 3)
  assert.equal(bought.data.addedInventory.unit, '个')
  const inv = h.steward.dispatch('inventory_list').data.items
  assert.ok(inv.some((item) => item.name === '番茄' && item.quantity === 3 && item.expiresAt === '2026-12-26'))
  assert.throws(
    () => h.steward.dispatch('shopping_set_status', { id: first.id, status: 'bought', addToInventory: true }),
    /避免重复/,
  )
  assert.equal(h.steward.dispatch('shopping_list').data.items.length, 1)
  h.steward.dispatch('shopping_set_status', { id: first.id, status: 'open' })
  assert.equal(h.steward.dispatch('shopping_list').data.items.length, 2)
})

test('数据版本、损坏与最近备份', (t) => {
  const h = setup()
  t.after(h.cleanup)
  h.steward.dispatch('budget_set', { totalYuan: 80 })
  for (let index = 0; index < 8; index += 1) {
    h.steward.dispatch('expense_add', { amountYuan: 1, category: `测试${index}` })
  }
  const backups = fs.readdirSync(path.join(h.dir, 'data', 'backups'))
  assert.ok(backups.length >= 1 && backups.length <= 5)
  const saved = JSON.parse(fs.readFileSync(h.dataFile, 'utf8'))
  assert.equal(saved.schemaVersion, 1)
  assert.equal(saved.transactions.length, 8)
  fs.writeFileSync(h.dataFile, '{ broken', 'utf8')
  assert.throws(() => h.steward.dispatch('overview'), (error) => error.code === 'DATA_CORRUPT')
  fs.writeFileSync(h.dataFile, JSON.stringify({ schemaVersion: 999 }), 'utf8')
  assert.throws(() => h.steward.dispatch('overview'), (error) => error.code === 'DATA_VERSION')
})
