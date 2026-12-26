// Build the static, text-only HowToCook catalogue bundled with 鲸鱼小管家.
// Source snapshot: a local dsh-cookbook@1.0.2 data/recipes.json (pass it explicitly).
// Upstream recipes: https://github.com/Anduin2017/HowToCook (Unlicense).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const sourceFile = process.argv[2] || process.env.HOWTOCOOK_SOURCE
if (!sourceFile) {
  process.stderr.write('Usage: node scripts/import-howtocook.mjs <path-to-dsh-cookbook/data/recipes.json> [output.json]\nOr set HOWTOCOOK_SOURCE to the same path.\n')
  process.exit(2)
}
const outputFile = process.argv[3] || path.join(root, 'data', 'howtocook-recipes.json')

const COUNT_UNIT = '个'
const UNIT_ALIASES = [
  ['千克', 'kg'],
  ['公斤', 'kg'],
  ['kg', 'kg'],
  ['克', 'g'],
  ['g', 'g'],
  ['毫升', 'ml'],
  ['ml', 'ml'],
  ['升', 'l'],
  ['l', 'l'],
  ['斤', '斤'],
  ['两', '两'],
  ['汤匙', { unit: 'ml', factor: 15 }],
  ['滴', { unit: 'ml', factor: 0.05 }],
  ['大勺', { unit: 'ml', factor: 15 }],
  ['茶匙', { unit: 'ml', factor: 5 }],
  ['小勺', { unit: 'ml', factor: 5 }],
  ['勺', { unit: 'ml', factor: 15 }],
  ['碗', { unit: 'ml', factor: 250 }],
  ['杯', { unit: 'ml', factor: 250 }],
  ['枚', COUNT_UNIT],
  ['只', COUNT_UNIT],
  ['颗', COUNT_UNIT],
  ['粒', COUNT_UNIT],
  ['根', COUNT_UNIT],
  ['条', COUNT_UNIT],
  ['片', COUNT_UNIT],
  ['块', COUNT_UNIT],
  ['瓣', COUNT_UNIT],
  ['棵', COUNT_UNIT],
  ['朵', COUNT_UNIT],
  ['把', COUNT_UNIT],
  ['段', COUNT_UNIT],
  ['张', COUNT_UNIT],
  ['圈', COUNT_UNIT],
  ['枝', COUNT_UNIT],
  ['束', COUNT_UNIT],
  ['头', COUNT_UNIT],
  ['尾', COUNT_UNIT],
  ['卷', COUNT_UNIT],
  ['株', COUNT_UNIT],
  ['支', COUNT_UNIT],
  ['小块', COUNT_UNIT],
  ['小片', COUNT_UNIT],
  ['小把', COUNT_UNIT],
  ['小段', COUNT_UNIT],
  ['小盒', '盒'],
  ['拇指块', COUNT_UNIT],
  ['扎', COUNT_UNIT],
  ['节', COUNT_UNIT],
  ['撮', COUNT_UNIT],
  ['叶', COUNT_UNIT],
  ['人份', '人份'],
  ['板', COUNT_UNIT],
  ['提', COUNT_UNIT],
  ['排', COUNT_UNIT],
  ['包', '包'],
  ['袋', '袋'],
  ['盒', '盒'],
  ['瓶', '瓶'],
  ['罐', '罐'],
  ['箱', '箱'],
  ['桶', '桶'],
  ['份', '份'],
  ['个', COUNT_UNIT],
]

const SEASONING =
  /^(食用盐|盐|精盐|海盐|生抽|老抽|酱油|味极鲜|蚝油|料酒|黄酒|白酒|白砂糖|白糖|砂糖|红糖|冰糖|绵白糖|味精|鸡精|松茸鲜|淀粉|玉米淀粉|土豆淀粉|红薯淀粉|胡椒粉|白胡椒粉|黑胡椒粉|黑胡椒|白胡椒|花椒|花椒粉|八角|桂皮|香叶|孜然|孜然粉|辣椒面|辣椒粉|五香粉|十三香|香油|芝麻油|食用油|色拉油|植物油|菜籽油|玉米油|花生油|橄榄油|辣椒油|红油|米醋|陈醋|香醋|白醋|苹果醋|蜂蜜|番茄酱|沙茶酱|豆瓣酱|甜面酱|黄豆酱|黄豆酱油|腐乳|白芝麻|黑芝麻|熟白芝麻|水|清水|热水|温水|开水|凉水|冰水|纯净水|饮用水)$/

const QUALITATIVE = /^(适量|少许|少量|若干|按需|随便|任意|酌情|个人口味|依个人口味|按个人口味|根据个人口味|可选|没有可不放|可不放|随意|若干|满|浸没|淹没过|没过.*)$/
const CN_NUMBERS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5 }

function round(value) {
  return Math.round(value * 1000) / 1000
}

function classifyUnit(rest) {
  const lower = rest.toLowerCase()
  for (const [alias, target] of UNIT_ALIASES) {
    const needle = alias.toLowerCase()
    if (!lower.startsWith(needle)) continue
    const remainder = lower.slice(needle.length)
    // Require a boundary so "g" does not consume "garlic"; units may be followed by punctuation, spaces or an explanation.
    if (/^[a-z]/i.test(needle) && /^[a-z]/i.test(remainder)) continue
    return { alias, target, remainder }
  }
  return null
}

export function normalizeAmount(rawAmount, ingredientName = '') {
  const raw = String(rawAmount ?? '').trim()
  const name = String(ingredientName ?? '').trim()
  const seasoning = SEASONING.test(name)
  if (!raw) {
    return { quantity: 1, unit: '适量', optional: seasoning, amountRaw: raw, amountKind: 'qualitative', seasoning }
  }
  if (QUALITATIVE.test(raw) || /适量|少许|酌情|按个人口味|依个人口味|随意/.test(raw)) {
    return { quantity: 1, unit: '适量', optional: seasoning, amountRaw: raw, amountKind: 'qualitative', seasoning }
  }
  let text = raw
    .replace(/\u00a0/g, ' ')
    .replace(/[～〜]/g, '~')
    .replace(/(\d)\s*[，,、]\s*(?=\d)/g, '$1-')
    .replace(/^约\s*/, '')
    .replace(/^大约\s*/, '')
    .trim()
  let quantity = null
  let rest = ''
  const sum = text.match(/^(\d+(?:\.\d+)?)\s*\+\s*(\d+(?:\.\d+)?)\s*(.{1,12})$/)
  if (sum) {
    const joined = `${Number(sum[1]) + Number(sum[2])}${sum[3]}`
    const parsed = normalizeAmount(joined, ingredientName)
    return { ...parsed, amountRaw: raw }
  }
  const fraction = text.match(/^(\d+)\s*\/\s*(\d+)\s*(.*)$/)
  const mixed = text.match(/^(\d+)\s+(?:又|又?)\s*(\d+)\s*\/\s*(\d+)\s*(.*)$/)
  const decimal = text.match(/^(\d+(?:\.\d+)?)\s*(?:[-~—–至到]\s*\d+(?:\.\d+)?)?\s*(.*)$/)
  if (mixed) {
    quantity = Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3])
    rest = mixed[4].trim()
  } else if (fraction) {
    quantity = Number(fraction[1]) / Number(fraction[2])
    rest = fraction[3].trim()
  } else if (decimal) {
    quantity = Number(decimal[1])
    rest = decimal[2].trim()
  } else if (/^[零一二两三四五六七八九十半]/.test(text)) {
    const first = text[0]
    quantity = CN_NUMBERS[first]
    rest = text.slice(1).trim()
  }
  if (quantity === null || !Number.isFinite(quantity)) {
    return { quantity: 1, unit: '适量', optional: seasoning, amountRaw: raw, amountKind: 'qualitative', seasoning }
  }
  const classified = classifyUnit(rest)
  if (!classified) {
    // A bare number is treated as a count; an unrecognised suffix is kept as an optional note rather than a guessed quantity.
    if (!rest) {
      return { quantity: round(quantity), unit: COUNT_UNIT, optional: seasoning, amountRaw: raw, amountKind: 'count', seasoning }
    }
    return { quantity: 1, unit: '适量', optional: seasoning, amountRaw: raw, amountKind: 'unparsed', seasoning }
  }
  let unit
  if (typeof classified.target === 'string') unit = classified.target
  else {
    quantity *= classified.target.factor
    unit = classified.target.unit
  }
  const amountKind = ['g', 'kg', '斤', '两'].includes(unit) ? 'mass' : ['ml', 'l'].includes(unit) ? 'volume' : 'count'
  return { quantity: round(quantity), unit, optional: seasoning, amountRaw: raw, amountKind, seasoning }
}

function splitLongText(text, max = 480) {
  const source = String(text || '').trim()
  if (!source) return []
  if (source.length <= max) return [source]
  const chunks = []
  let rest = source
  while (rest.length > max) {
    const window = rest.slice(0, max)
    let cut = Math.max(
      window.lastIndexOf('。'),
      window.lastIndexOf('；'),
      window.lastIndexOf('！'),
      window.lastIndexOf('？'),
      window.lastIndexOf('\n'),
      window.lastIndexOf('，'),
    )
    if (cut < max * 0.55) cut = max - 1
    chunks.push(rest.slice(0, cut + 1).trim())
    rest = rest.slice(cut + 1).trim()
  }
  if (rest) chunks.push(rest)
  return chunks.filter(Boolean)
}

function normalizeIngredient(raw) {
  const parsed = normalizeAmount(raw.amount, raw.name)
  return {
    name: String(raw.name || '').trim(),
    quantity: parsed.quantity,
    unit: parsed.unit,
    optional: parsed.optional,
    amountRaw: parsed.amountRaw,
    amountKind: parsed.amountKind,
  }
}

export function normalizeRecipe(raw) {
  const ingredients = (raw.ingredients || []).map(normalizeIngredient)
  const steps = (raw.steps || []).flatMap((step) => splitLongText(typeof step === 'string' ? step : step.text))
  const difficulty = Number.isFinite(raw.difficulty) ? raw.difficulty : null
  const calories = Number.isFinite(raw.calories) ? raw.calories : null
  const meta = ['HowToCook', raw.category || '', difficulty === null ? '' : `难度${difficulty}`, calories === null ? '' : `约${calories}千卡`]
    .filter(Boolean)
    .join(' · ')
  return {
    id: `howtocook:${raw.id}`,
    title: String(raw.name || '').trim(),
    source: 'HowToCook',
    category: String(raw.category || '').trim(),
    ingredients,
    steps,
    tips: (raw.tips || []).map((tip) => String(tip).trim()).filter(Boolean),
    intro: String(raw.intro || '').trim(),
    difficulty,
    calories,
    note: meta.slice(0, 500),
    upstreamPath: String(raw.path || raw.id || ''),
    upstreamUrl: String(raw.url || ''),
    license: 'Unlicense',
    builtIn: true,
    recommendable: ingredients.length > 0,
    missingFields: [...(ingredients.length === 0 ? ['ingredients'] : []), ...(steps.length === 0 ? ['steps'] : [])],
  }
}

function main() {
  const source = JSON.parse(fs.readFileSync(sourceFile, 'utf8'))
  const rawRecipes = (source.categories || []).flatMap((category) => (category.recipes || []).map((recipe) => ({ ...recipe, category: recipe.category || category.name })))
  const recipes = rawRecipes.map(normalizeRecipe)
  const titles = new Set(recipes.map((recipe) => recipe.title))
  if (recipes.length !== rawRecipes.length) throw new Error('Recipe count changed during normalization')
  if (titles.size !== recipes.length) throw new Error('Duplicate recipe titles in HowToCook snapshot')
  const unparsed = recipes.flatMap((recipe) => recipe.ingredients.filter((ingredient) => ingredient.amountKind === 'unparsed').map((ingredient) => ({ title: recipe.title, ...ingredient })))
  const qualitative = recipes.flatMap((recipe) => recipe.ingredients.filter((ingredient) => ingredient.amountKind === 'qualitative'))
  const incomplete = recipes.filter((recipe) => recipe.missingFields.length)
  const categories = [...new Set(recipes.map((recipe) => recipe.category))]
  const output = {
    schemaVersion: 1,
    source: {
      name: 'HowToCook',
      repo: source.source?.repo || 'Anduin2017/HowToCook',
      url: source.source?.url || 'https://github.com/Anduin2017/HowToCook',
      license: source.source?.license || 'Unlicense',
      snapshotGeneratedAt: source.source?.generatedAt || null,
      importedVia: 'dsh-cookbook@1.0.2 data/recipes.json (local package, text only)',
      note: 'Upstream recipe text is public domain under the Unlicense. Images are not bundled; upstreamUrl points back to the source.',
    },
    stats: {
      recipes: recipes.length,
      categories: categories.length,
      ingredients: recipes.reduce((sum, recipe) => sum + recipe.ingredients.length, 0),
      qualitativeAmounts: qualitative.length,
      unparsedAmounts: unparsed.length,
      incompleteRecipes: incomplete.length,
      steps: recipes.reduce((sum, recipe) => sum + recipe.steps.length, 0),
    },
    categories,
    recipes,
  }
  fs.mkdirSync(path.dirname(outputFile), { recursive: true })
  fs.writeFileSync(outputFile, `${JSON.stringify(output)}\n`, 'utf8')
  process.stdout.write(`Imported ${recipes.length} HowToCook recipes (${output.stats.ingredients} ingredients; ${output.stats.qualitativeAmounts} qualitative; ${output.stats.unparsedAmounts} unparsed) -> ${outputFile}\n`)
  if (incomplete.length) process.stdout.write(`Incomplete source recipes (kept for browsing, skipped by recommender): ${JSON.stringify(incomplete.map((recipe) => ({ title: recipe.title, missingFields: recipe.missingFields })) )}\n`)
  if (unparsed.length) process.stdout.write(`Unparsed sample: ${JSON.stringify(unparsed.slice(0, 12))}\n`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
