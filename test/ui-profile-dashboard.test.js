import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { HomeSteward } from '../src/steward.js'
import { periodBounds } from '../src/dashboard.js'
import * as plugin from '../lib/index.js'

function tempSteward(t, now = '2026-12-25T10:00:00+08:00') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-ui-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const options = { dataFile: path.join(dir, 'data.json'), profileFile: path.join(dir, 'profile.json'), priceDbFile: path.join(dir, 'price.sqlite'), preferencesFile: path.join(dir, 'prefs.json'), now: () => new Date(now) }
  return { dir, steward: new HomeSteward(options), options }
}

test('三模式档案默认居家，月起始日 26，修改可持久化并留备份', (t) => {
  const { steward, options } = tempSteward(t)
  const initial = steward.dispatch('profile_get')
  assert.equal(initial.data.profile.mode, 'home')
  assert.equal(initial.data.profile.monthStartDay, 26)
  assert.equal(initial.data.profile.rolePrompt, '')
  const saved = steward.dispatch('profile_update', { mode: 'work', monthStartDay: 15, rolePrompt: '说话简洁', preferences: { work: '先列清单', interests: '鲸鱼' } })
  assert.equal(saved.data.profile.mode, 'work')
  assert.equal(saved.data.profile.preferences.interests, '鲸鱼')
  assert.equal(JSON.parse(fs.readFileSync(options.profileFile, 'utf8')).monthStartDay, 15)
  steward.dispatch('profile_update', { monthStartDay: 28 })
  assert.ok(fs.readdirSync(path.join(path.dirname(options.profileFile), 'backups')).length >= 1)
  assert.throws(() => steward.dispatch('profile_update', { mode: 'holiday' }), /home/)
  assert.throws(() => steward.dispatch('profile_update', { monthStartDay: 99 }), /1–31/)
})

test('工作模式不启用库存；居家与混合启用库存，账本始终保留', (t) => {
  const { steward } = tempSteward(t)
  steward.dispatch('expense_add', { amountYuan: 12.5, category: '测试' })
  steward.dispatch('inventory_add', { name: '番茄', quantity: 500, unit: 'g' })
  assert.match(steward.dispatch('overview').summary, /冰箱 1 项/)
  steward.dispatch('profile_update', { mode: 'work' })
  assert.throws(() => steward.dispatch('inventory_add', { name: '鸡蛋', quantity: 2, unit: '个' }), /工作模式/)
  assert.match(steward.dispatch('overview').summary, /工作模式：不启用冰箱库存/)
  const dash = steward.dispatch('dashboard')
  assert.equal(dash.data.inventory.length, 0)
  assert.equal(dash.data.transactionCount, 1)
  assert.equal(steward.dispatch('inventory_list').data.items.length, 0)
  steward.dispatch('profile_update', { mode: 'home' })
  assert.equal(steward.dispatch('inventory_list').data.items.length, 1)
  steward.dispatch('profile_update', { mode: 'mixed' })
  const mixed = steward.dispatch('profile_get')
  assert.equal(mixed.data.profile.mode, 'mixed')
  assert.match(mixed.summary, /混合模式/)
  steward.dispatch('inventory_add', { name: '鸡毛菜', quantity: 1, unit: '袋' })
  const mixedDash = steward.dispatch('dashboard')
  assert.equal(mixedDash.data.inventory.length, 2)
  assert.equal(mixedDash.data.transactionCount, 1)
  assert.equal(steward.dispatch('inventory_list').data.items.length, 2)
})

test('热力图按可配置月起始日划分，只统计真实本地记录', (t) => {
  const { steward } = tempSteward(t)
  steward.dispatch('expense_add', { amountYuan: 20, category: '买菜' })
  steward.dispatch('inventory_add', { name: '鸡毛菜', quantity: 250, unit: 'g' })
  const d = steward.dispatch('dashboard').data
  assert.equal(d.period.start, '2026-11-26')
  assert.equal(d.period.end, '2026-12-26')
  assert.equal(d.heatmap.length, 30)
  const today = d.heatmap.find((x) => x.date === '2026-12-25')
  assert.equal(today.count, 2)
  assert.equal(today.events.length, 2)
  assert.equal(d.heatmap.find((x) => x.date === '2026-12-24').count, 0)
  assert.equal(d.heatmap.find((x) => x.date === '2026-12-24').level, 0)
  const prev = steward.dispatch('dashboard', { periodOffset: -1 }).data.period
  assert.equal(prev.start, '2026-10-26')
  assert.equal(periodBounds('2026-12-25', 26, 0).start, '2026-11-26')
  assert.equal(periodBounds('2026-12-25', 1, 0).start, '2026-12-01')
})

test('宿主 HTTP 入口返回热力图并可保存模式（同源本地路由）', async (t) => {
  const { steward, options } = tempSteward(t)
  let handler
  let tool
  const ctx = {
    tools: { register(d) { tool = d } },
    webServer: { register(route) { handler = route.handler; return () => {} } },
    get(name) { return name === 'schedule' ? { catalog: async () => [{ id: 's1', name: '每日巡检', enabled: true, status: 'active', nextRunAt: '2026-12-26T00:30:00Z' }] } : undefined },
  }
  plugin.apply(ctx, { createSteward: () => new HomeSteward(options) })
  assert.equal(tool.name, 'bluefish_home_steward_query')
  const call = async (method, url, body) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    req.method = method; req.url = url
    const out = { status: 0, body: '' }
    const res = { headersSent: false, statusCode: 0, setHeader() {}, end(v) { out.status = this.statusCode; out.body += String(v || '') } }
    await handler(req, res)
    return { status: out.status, json: JSON.parse(out.body) }
  }
  const snap = await call('GET', '/api/bluefish-home-steward/dashboard?offset=0')
  assert.equal(snap.status, 200)
  assert.equal(snap.json.ok, true)
  assert.equal(snap.json.profile.mode, 'home')
  assert.equal(snap.json.period.start, '2026-11-26')
  assert.equal(snap.json.schedule.tasks[0].title, '每日巡检')
  const update = await call('POST', '/api/bluefish-home-steward/profile', { mode: 'work', monthStartDay: 1 })
  assert.equal(update.status, 200)
  assert.equal(update.json.data.profile.mode, 'work')
  const after = await call('GET', '/api/bluefish-home-steward/dashboard?offset=0')
  assert.equal(after.json.profile.monthStartDay, 1)
  assert.equal(after.json.period.start, '2026-12-01')
  assert.equal(fs.existsSync(options.profileFile), true)
})
