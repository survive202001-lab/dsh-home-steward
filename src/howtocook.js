import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const HOWTOCOOK_DATA_FILE = path.join(root, 'data', 'howtocook-recipes.json')

let cached = null

/**
 * Load the static text catalogue bundled with the plugin. The returned records
 * are read-only mirrors of the build artefact; personal recipes stay in the
 * user's local ledger and are never mixed into this file.
 */
export function loadHowToCookRecipes(file = HOWTOCOOK_DATA_FILE) {
  if (file === HOWTOCOOK_DATA_FILE && cached) return cached
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  const recipes = (raw.recipes || []).map((recipe) => Object.freeze({
    ...recipe,
    ingredients: Object.freeze(recipe.ingredients.map((item) => Object.freeze({ ...item }))),
    steps: Object.freeze([...recipe.steps]),
    tips: Object.freeze([...(recipe.tips || [])]),
  }))
  const result = Object.freeze({ ...raw, recipes: Object.freeze(recipes) })
  if (file === HOWTOCOOK_DATA_FILE) cached = result
  return result
}
