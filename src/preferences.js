import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { StewardError } from './money.js'
import { assertNoPrivateFields, assertPlainObject } from './validate.js'
import { canonicalizeItemKey } from './item-key.js'

const here = path.dirname(fileURLToPath(import.meta.url))

export function defaultPreferencesFile() {
  return process.env.HOME_STEWARD_PREFERENCES || path.resolve(here, '..', 'data', 'purchase_preferences.json')
}

export class PreferenceStore {
  constructor(file = defaultPreferencesFile()) {
    this.file = path.resolve(file)
  }

  load() {
    if (!fs.existsSync(this.file)) {
      return {
        path: this.file,
        exists: false,
        schemaVersion: 1,
        status: 'missing',
        updated_at: null,
        note: '',
        items: [],
      }
    }
    let raw
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
    } catch (error) {
      throw new StewardError('PREFERENCES_CORRUPT', `偏好文件无法读取或 JSON 已损坏：${this.file}（${error.message}）`)
    }
    let envelope
    if (Array.isArray(raw)) {
      // 兼容只有条目数组的旧手写文件，但没有显式 confirmed 就一律按草稿。
      envelope = { schemaVersion: 1, status: 'draft', updated_at: null, note: '', items: raw }
    } else {
      assertPlainObject(raw, '偏好文件根节点')
      if (!Array.isArray(raw.items)) {
        throw new StewardError('PREFERENCES_CORRUPT', 'purchase_preferences.json 需要 items 数组')
      }
      if (!['draft', 'confirmed'].includes(raw.status)) {
        throw new StewardError(
          'PREFERENCES_CORRUPT',
          'purchase_preferences.json 必须显式写 status 为 draft 或 confirmed；缺失或未知状态不会当作已确认偏好',
        )
      }
      envelope = raw
    }
    assertNoPrivateFields(envelope, 'purchase_preferences')
    const seen = new Set()
    const items = envelope.items.map((entry, index) => {
      const item = assertPlainObject(entry, `purchase_preferences.items[${index}]`)
      const itemKey = canonicalizeItemKey(item.item_key ?? item.itemKey)
      if (!itemKey) throw new StewardError('PREFERENCES_CORRUPT', `偏好第 ${index + 1} 项缺少 item_key`)
      if (seen.has(itemKey)) {
        throw new StewardError('PREFERENCES_CORRUPT', `偏好 item_key 重复：${itemKey}`)
      }
      seen.add(itemKey)
      return {
        ...item,
        item_key: itemKey,
        preferred_platforms: Array.isArray(item.preferred_platforms) ? item.preferred_platforms : [],
        avoid_platforms: Array.isArray(item.avoid_platforms) ? item.avoid_platforms : [],
        preferred_brands: Array.isArray(item.preferred_brands) ? item.preferred_brands : [],
        avoid_ingredients: Array.isArray(item.avoid_ingredients) ? item.avoid_ingredients : [],
      }
    })
    return {
      path: this.file,
      exists: true,
      schemaVersion: envelope.schemaVersion ?? 1,
      status: envelope.status,
      updated_at: envelope.updated_at ?? null,
      note: envelope.note ?? '',
      items,
    }
  }

  get(itemKey) {
    const target = canonicalizeItemKey(itemKey)
    const data = this.load()
    return { ...data, items: [], entry: data.items.find((item) => item.item_key === target) ?? null }
  }
}
