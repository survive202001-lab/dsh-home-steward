import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { StewardError } from './money.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PROFILE_MODES = ['home', 'work', 'mixed']
export const MODE_LABELS = Object.freeze({ home: '居家', work: '工作', mixed: '混合' })
export const modeLabel = (mode) => MODE_LABELS[mode] || MODE_LABELS.home
export const inventoryEnabled = (mode) => mode !== 'work'
export const defaultProfileFile = () =>
  process.env.HOME_STEWARD_PROFILE || path.join(ROOT, 'data', 'steward-profile.json')

const text = (value, fallback = '') => (typeof value === 'string' ? value.slice(0, 4000) : fallback)

export function emptyProfile(nowIso = new Date().toISOString()) {
  return {
    schemaVersion: 1,
    mode: 'home',
    monthStartDay: 26,
    rolePrompt: '',
    preferences: { daily: '', work: '', interests: '' },
    createdAt: nowIso,
    updatedAt: nowIso,
  }
}

function normalize(raw, nowIso) {
  const base = emptyProfile(nowIso)
  if (!raw || raw.schemaVersion !== 1 || typeof raw !== 'object') return base
  const day = Number.isInteger(raw.monthStartDay) ? Math.min(31, Math.max(1, raw.monthStartDay)) : 26
  return {
    schemaVersion: 1,
    mode: PROFILE_MODES.includes(raw.mode) ? raw.mode : 'home',
    monthStartDay: day,
    rolePrompt: text(raw.rolePrompt),
    preferences: {
      daily: text(raw.preferences?.daily),
      work: text(raw.preferences?.work),
      interests: text(raw.preferences?.interests),
    },
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso,
  }
}

/** Local-only profile for the three steward modes. Kept separate from the ledger. */
export class ProfileStore {
  constructor({ file = defaultProfileFile(), now = () => new Date() } = {}) {
    this.file = file
    this.now = now
  }

  load() {
    const nowIso = new Date(this.now()).toISOString()
    if (!fs.existsSync(this.file)) return emptyProfile(nowIso)
    try {
      return normalize(JSON.parse(fs.readFileSync(this.file, 'utf8')), nowIso)
    } catch {
      throw new StewardError('PROFILE_CORRUPT', '小管家模式档案无法解析；原文件未改动，请先备份后检查。')
    }
  }

  save(profile) {
    const dir = path.dirname(this.file)
    fs.mkdirSync(dir, { recursive: true })
    if (fs.existsSync(this.file)) {
      fs.mkdirSync(path.join(dir, 'backups'), { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      fs.copyFileSync(this.file, path.join(dir, 'backups', `steward-profile.before-${stamp}.json`))
    }
    const tmp = `${this.file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, `${JSON.stringify(profile, null, 2)}\n`, 'utf8')
    fs.renameSync(tmp, this.file)
  }

  update(patch) {
    const nowIso = new Date(this.now()).toISOString()
    const current = this.load()
    const next = { ...current, preferences: { ...current.preferences }, updatedAt: nowIso }
    if (patch.mode !== undefined) {
      if (!PROFILE_MODES.includes(patch.mode)) throw new StewardError('INVALID_MODE', 'mode 只能是 home（居家）、work（工作）或 mixed（混合）')
      next.mode = patch.mode
    }
    if (patch.monthStartDay !== undefined) {
      const day = Number(patch.monthStartDay)
      if (!Number.isInteger(day) || day < 1 || day > 31) throw new StewardError('INVALID_DAY', '月起始日必须是 1–31 的整数')
      next.monthStartDay = day
    }
    if (patch.rolePrompt !== undefined) next.rolePrompt = text(patch.rolePrompt).trim()
    if (patch.preferences !== undefined) {
      if (!patch.preferences || typeof patch.preferences !== 'object' || Array.isArray(patch.preferences)) {
        throw new StewardError('INVALID_PREFERENCES', 'preferences 必须是对象')
      }
      for (const key of ['daily', 'work', 'interests']) {
        if (patch.preferences[key] !== undefined) next.preferences[key] = text(patch.preferences[key]).trim()
      }
    }
    this.save(next)
    return next
  }
}
