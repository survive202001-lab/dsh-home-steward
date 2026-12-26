import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { StewardError } from './money.js'

export const SCHEMA_VERSION = 1
const here = path.dirname(fileURLToPath(import.meta.url))

export function defaultDataFile() {
  return process.env.HOME_STEWARD_DATA || path.resolve(here, '..', 'data', 'home-steward.json')
}

export function emptyState(nowIso = new Date().toISOString()) {
  return {
    schemaVersion: SCHEMA_VERSION,
    meta: { createdAt: nowIso, updatedAt: nowIso },
    settings: {
      timezone: 'Asia/Shanghai',
      currency: 'CNY',
      expiryWarnDays: 3,
      defaultAddressTag: '家',
      referenceMaxAgeHours: { default: 168, 叮咚: 72, 京东: 168 },
    },
    budgets: {},
    transactions: [],
    inventory: [],
    priceSnapshots: [],
    recipes: [],
    shoppingList: [],
    checkins: [],
    workUsage: [],
  }
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StewardError('DATA_CORRUPT', '数据文件根节点必须是对象')
  }
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new StewardError('DATA_VERSION', `不支持的数据版本：${raw.schemaVersion}（当前只支持 ${SCHEMA_VERSION}）`)
  }
  const base = emptyState(raw.meta?.createdAt || new Date().toISOString())
  const state = { ...base, ...raw }
  state.meta = { ...base.meta, ...(raw.meta || {}) }
  state.settings = {
    ...base.settings,
    ...(raw.settings || {}),
    referenceMaxAgeHours: {
      ...base.settings.referenceMaxAgeHours,
      ...(raw.settings?.referenceMaxAgeHours || {}),
    },
  }
  for (const key of ['inventory', 'priceSnapshots', 'recipes', 'shoppingList', 'transactions', 'checkins', 'workUsage']) {
    if (!Array.isArray(state[key])) throw new StewardError('DATA_CORRUPT', `字段 ${key} 必须是数组`)
  }
  if (!state.budgets || typeof state.budgets !== 'object' || Array.isArray(state.budgets)) {
    throw new StewardError('DATA_CORRUPT', '字段 budgets 必须是对象')
  }
  return state
}

export class JsonStore {
  constructor(file = defaultDataFile()) {
    this.file = path.resolve(file)
    this.backupDir = path.join(path.dirname(this.file), 'backups')
  }

  load() {
    if (!fs.existsSync(this.file)) return emptyState()
    let raw
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
    } catch (error) {
      throw new StewardError('DATA_CORRUPT', `数据文件无法读取或 JSON 已损坏：${this.file}（${error.message}）`)
    }
    return normalizeState(raw)
  }

  save(state) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    if (fs.existsSync(this.file)) this.#backup()
    const temp = `${this.file}.${process.pid}.tmp`
    fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    fs.renameSync(temp, this.file)
  }

  #backup() {
    fs.mkdirSync(this.backupDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const base = path.basename(this.file, path.extname(this.file))
    fs.copyFileSync(this.file, path.join(this.backupDir, `${base}.${stamp}.json`))
    const backups = fs
      .readdirSync(this.backupDir)
      .filter((name) => name.startsWith(`${base}.`) && name.endsWith('.json'))
      .sort()
    for (const old of backups.slice(0, Math.max(0, backups.length - 5))) {
      fs.rmSync(path.join(this.backupDir, old), { force: true })
    }
  }
}
