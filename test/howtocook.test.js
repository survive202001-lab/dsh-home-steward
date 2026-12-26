import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HomeSteward } from '../src/steward.js'
import { loadHowToCookRecipes } from '../src/howtocook.js'
import { normalizeAmount } from '../scripts/import-howtocook.mjs'

const data = loadHowToCookRecipes()
const now = () => new Date('2026-12-26T10:00:00+08:00')

test('HowToCook 373 道文字菜谱完整、可追溯、无重复', () => {
  assert.equal(data.schemaVersion, 1)
  assert.equal(data.source.name, 'HowToCook')
  assert.equal(data.source.license, 'Unlicense')
  assert.match(data.source.url, /Anduin2017\/HowToCook/)
  assert.equal(data.recipes.length, 373)
  assert.equal(data.stats.recipes, 373)
  assert.equal(data.stats.categories, 10)
  assert.equal(data.stats.ingredients, 3748)
  assert.equal(data.stats.qualitativeAmounts, 1006)
  assert.equal(data.stats.unparsedAmounts, 22)
  assert.equal(data.stats.incompleteRecipes, 2)
  assert.equal(new Set(data.recipes.map((item) => item.id)).size, 373)
  assert.equal(new Set(data.recipes.map((item) => item.title)).size, 373)
  for (const recipe of data.recipes) {
    assert.equal(recipe.source, 'HowToCook')
    assert.equal(recipe.builtIn, true)
    assert.equal(recipe.license, 'Unlicense')
    assert.ok(recipe.title)
    assert.ok(recipe.upstreamPath.endsWith('.md'))
    assert.ok(recipe.steps.length > 0)
    assert.ok(recipe.steps.every((step) => step.length > 0 && step.length <= 500))
    assert.equal(recipe.recommendable, recipe.ingredients.length > 0)
    assert.equal(recipe.missingFields.includes('ingredients'), recipe.ingredients.length === 0)
  }
})

test('HowToCook 用量归一保留原始文本并区分主料和调料', () => {
  assert.deepEqual(
    (({ quantity, unit, optional, amountKind }) => ({ quantity, unit, optional, amountKind }))(normalizeAmount('2 袋', '豆腐')),
    { quantity: 2, unit: '袋', optional: false, amountKind: 'count' },
  )
  assert.equal(normalizeAmount('1/2 个', '鸡蛋').quantity, 0.5)
  const summed = normalizeAmount('10 + 25 ml', '米酒')
  assert.equal(summed.quantity, 35)
  assert.equal(summed.unit, 'ml')
  assert.equal(summed.amountKind, 'volume')
  const spoon = normalizeAmount('2 勺', '生抽')
  assert.equal(spoon.quantity, 30)
  assert.equal(spoon.unit, 'ml')
  assert.equal(spoon.optional, true)
  assert.equal(normalizeAmount('适量', '盐').optional, true)
  assert.equal(normalizeAmount('适量', '土豆').optional, false)
  const handful = normalizeAmount('1 把', '菠菜')
  assert.equal(handful.unit, '个')
  assert.equal(handful.optional, false)
  const odd = normalizeAmount('3 : 2 : 2', '糖醋汁')
  assert.equal(odd.amountKind, 'unparsed')
  assert.equal(odd.amountRaw, '3 : 2 : 2')
  assert.equal(odd.quantity, 1)
})

test('个人菜谱与内置 HowToCook 可查、可筛、可推荐，但内置只读', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-howtocook-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const steward = new HomeSteward({ dataFile: path.join(dir, 'state.json'), now, builtInRecipes: data.recipes })
  const all = steward.recipeList()
  assert.equal(all.data.total, 373)
  assert.equal(all.data.personalCount, 0)
  assert.equal(all.data.builtInCount, 373)
  assert.match(all.summary, /共 373 道菜谱/)
  const search = steward.recipeSearch({ query: '土豆', source: 'builtin', limit: 5 })
  assert.equal(search.action, 'recipe_search')
  assert.ok(search.data.total > 0)
  assert.ok(search.data.recipes.length <= 5)
  assert.ok(search.data.recipes.every((recipe) => recipe.builtIn && recipe.source === 'HowToCook'))
  assert.ok(search.data.recipes.every((recipe) => [recipe.title, recipe.category, recipe.intro, ...recipe.ingredients.map((item) => item.name)].join(' ').includes('土豆')))
  const vegetarian = steward.recipeSearch({ category: '素菜', source: 'builtin', limit: 3 })
  assert.ok(vegetarian.data.total > 0)
  assert.ok(vegetarian.data.recipes.every((recipe) => recipe.category === '素菜'))
  assert.throws(() => steward.recipeSearch({ source: '网上' }), (error) => error.code === 'INVALID_SOURCE')

  const added = steward.recipeAdd({
    title: '测试私房菜',
    ingredients: [{ name: '鸡蛋', quantity: 1, unit: '个' }],
    steps: ['煮熟即可'],
    source: '自建',
  })
  assert.equal(added.ok, true)
  const personal = steward.recipeList({ source: 'personal' })
  assert.equal(personal.data.total, 1)
  assert.equal(personal.data.recipes[0].title, '测试私房菜')
  const mixed = steward.recipeSearch({ query: '测试私房菜' })
  assert.equal(mixed.data.total, 1)
  assert.equal(mixed.data.personalCount, 1)
  assert.equal(steward.recipeList().data.total, 374)
  assert.throws(
    () => steward.recipeAdd({ title: data.recipes[0].title, ingredients: [{ name: '盐', quantity: 1, unit: 'g' }], steps: ['重复'] }),
    (error) => error.code === 'DUPLICATE_RECIPE',
  )
  assert.throws(() => steward.recipeRemove({ id: data.recipes[0].id }), (error) => error.code === 'BUILT_IN_RECIPE')
  assert.equal(steward.recipeList({ source: 'builtin' }).data.total, 373)
})

test('内置菜谱推荐按库存匹配并保留生源标记', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-howtocook-suggest-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const target = data.recipes.find((recipe) => {
    if (!recipe.recommendable) return false
    const required = recipe.ingredients.filter((item) => !item.optional)
    return required.length >= 1 && required.length <= 3 && required.some((item) => item.unit === 'g')
  })
  assert.ok(target)
  const steward = new HomeSteward({ dataFile: path.join(dir, 'state.json'), now, builtInRecipes: data.recipes })
  for (const ingredient of target.ingredients.filter((item) => !item.optional)) {
    const loose = ['qualitative', 'unparsed'].includes(ingredient.amountKind)
    const added = steward.inventoryAdd({
      name: ingredient.name,
      quantity: loose ? 1 : Math.max(ingredient.quantity, 0.01),
      unit: loose ? '个' : ingredient.unit,
      category: '其他',
    })
    assert.equal(added.ok, true)
  }
  const suggested = steward.recipeSuggest({ limit: 10, maxMissing: 0 })
  assert.ok(suggested.data.recipes.some((recipe) => recipe.id === target.id && recipe.canCook && recipe.source === 'HowToCook'), `应推荐到 ${target.title}`)
  assert.ok(suggested.data.recipes.every((recipe) => recipe.source === 'HowToCook' && recipe.canCook))
  assert.equal(suggested.data.builtInCount, 373)
  assert.equal(suggested.data.personalCount, 0)
  const maybe = steward.recipeSuggest({ limit: 3, maxMissing: 99 })
  assert.equal(maybe.data.recipes.length, 3)
  assert.ok(maybe.data.recipes.some((recipe) => recipe.source === 'HowToCook'))
})
