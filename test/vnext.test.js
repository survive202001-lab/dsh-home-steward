import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { HomeSteward } from '../src/steward.js'
import * as plugin from '../lib/index.js'
import { classifyFood, healthCheck, reviewWorkUsage } from '../src/vnext.js'

function make(t, now = '2026-12-25T10:00:00+08:00') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-vnext-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const clock = { now }
  const options = {
    dataFile: path.join(dir, 'data.json'), profileFile: path.join(dir, 'profile.json'),
    priceDbFile: path.join(dir, 'price.sqlite'), preferencesFile: path.join(dir, 'prefs.json'),
    now: () => new Date(clock.now),
  }
  return { dir, options, clock, steward: new HomeSteward(options) }
}

test('vNext 默认值兼容旧档案，模式权限按矩阵生效', (t) => {
  const { steward, options, dir } = make(t)
  const p = steward.dispatch('profile_get').data.profile
  assert.equal(p.mode, 'home')
  assert.equal(p.healthMealMode, false)
  assert.equal(p.workUsagePlan, null)
  assert.deepEqual(p.checkinSettings, { enabled: true, time: '09:00' })
  assert.equal(p.rolePrompt, '')
  assert.throws(() => steward.dispatch('work_usage_plan_set', { type: 'monthly_reference', unit: 'yuan', monthlyLimit: 80 }), /居家模式/)
  steward.dispatch('profile_update', { mode: 'work' })
  assert.throws(() => steward.dispatch('profile_update', { healthMealMode: true }), /工作模式/)
  assert.throws(() => steward.dispatch('health_check', { days: [{ date: '2026-12-25', ingredients: ['鸡蛋'] }] }), /工作模式/)
  assert.throws(() => steward.dispatch('checkin_skip', { date: '2026-12-24' }), /工作模式/)
  const workDash = steward.dispatch('dashboard').data
  assert.equal(workDash.checkins.available, false)
  assert.equal(workDash.healthMeal.available, false)
  assert.equal(workDash.workReview.available, false)
  // 混合模式同时保留居家园与工作选项。
  steward.dispatch('profile_update', { mode: 'mixed', healthMealMode: true, checkinSettings: { enabled: true, time: '08:30' } })
  steward.dispatch('work_usage_plan_set', { type: 'monthly_reference', unit: 'tokens', monthlyLimit: 5000 })
  const mixed = steward.dispatch('dashboard').data
  assert.equal(mixed.profile.mode, 'mixed')
  assert.equal(mixed.checkins.available, true)
  assert.equal(mixed.healthMeal.enabled, true)
  assert.equal(mixed.workReview.plan.type, 'monthly_reference')
  assert.equal(mixed.healthMeal.available, true)
  // 旧版档案文件（没有新增字段）仍可读取。
  fs.writeFileSync(options.profileFile, JSON.stringify({ schemaVersion: 1, mode: 'home', monthStartDay: 26, preferences: {}, rolePrompt: '', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }))
  const migrated = steward.dispatch('dashboard').data.profile
  assert.equal(migrated.healthMealMode, false)
  assert.equal(migrated.workUsagePlan, null)
  assert.ok(fs.existsSync(dir))
})

test('混合模式两本账一起算：同币种才合计，未设预算/不可用/tokens 时明说不能合计', (t) => {
  const { steward } = make(t, '2026-12-10T10:00:00+08:00')
  assert.equal(steward.dispatch('dashboard').data.mixedSummary, null, '居家模式不产混合摘要')
  steward.dispatch('profile_update', { mode: 'mixed' })
  steward.dispatch('work_usage_plan_set', { type: 'monthly_reference', unit: 'yuan', monthlyLimit: 80 })
  let dash = steward.dispatch('dashboard')
  assert.equal(dash.data.mixedSummary.mode, 'mixed')
  assert.equal(dash.data.mixedSummary.combined.available, false)
  assert.match(dash.data.mixedSummary.combined.reason, /尚未设置预算/)
  steward.dispatch('budget_set', { month: '2026-12', totalYuan: 100 })
  steward.dispatch('expense_add', { amountYuan: 30, category: '买菜' })
  steward.dispatch('work_usage_record', { date: '2026-12-09', yuan: 50 })
  dash = steward.dispatch('dashboard')
  const mixed = dash.data.mixedSummary
  assert.equal(mixed.combined.available, true)
  assert.equal(mixed.combined.lifeRemainingYuan, 70)
  assert.equal(mixed.combined.workRemainingYuan, 30)
  assert.equal(mixed.combined.remainingYuan, 100)
  assert.match(mixed.text, /合计可安排/)
  assert.match(dash.summary, /混合模式/)
  assert.match(steward.dispatch('overview').summary, /混合模式/)
  // 分账不互相填充：伙食已花仍是 30，工作用量记录没有进入伙食预算。
  assert.equal(steward.dispatch('budget_status', { month: '2026-12' }).data.budget.spentCents, 3000)
  // 换成 tokens 单位 → 不同单位不能相加。
  steward.dispatch('work_usage_plan_set', { type: 'monthly_reference', unit: 'tokens', monthlyLimit: 5000 })
  steward.dispatch('work_usage_record', { tokens: 1000, unit: 'tokens' })
  const tokReview = steward.dispatch('work_usage_review')
  assert.equal(tokReview.data.mixedSummary.combined.available, false)
  assert.match(tokReview.data.mixedSummary.combined.reason, /tokens/)
  assert.match(tokReview.summary, /混合模式/)
})

test('前日消耗：计划不扣库存，用户确认只扣一次且按到期早优先，跳过不扣，失败原子回滚', (t) => {
  const { steward } = make(t)
  steward.dispatch('inventory_add', { name: '鸡蛋', quantity: 2, unit: '个', expiresAt: '2026-12-30' })
  steward.dispatch('inventory_add', { name: '鸡蛋', quantity: 3, unit: '个', expiresAt: '2026-12-26' })
  steward.dispatch('inventory_add', { name: '番茄', quantity: 500, unit: 'g' })
  steward.dispatch('checkin_plan_set', { date: '2026-12-24', items: [{ name: '鸡蛋', quantity: 1, unit: '个' }, { name: '番茄', quantity: 250, unit: 'g' }] })
  let d = steward.dispatch('dashboard').data
  assert.equal(d.checkins.pending.date, '2026-12-24')
  assert.equal(d.checkins.pending.planned.length, 2)
  assert.equal(steward.dispatch('inventory_list').data.items.find((x) => x.id === d.inventory.find((i) => i.name === '番茄').id).quantity, 500)
  // 一项库存不足时整笔不生效，不能先扣掉别的食材。
  assert.throws(() => steward.dispatch('checkin_confirm', { date: '2026-12-24', consumed: [{ name: '鸡蛋', quantity: 1, unit: '个' }, { name: '牛肉', quantity: 1, unit: '斤' }] }), /库存/)
  assert.equal(steward.dispatch('dashboard').data.checkins.pending.status, 'pending')
  assert.equal(steward.dispatch('inventory_list').data.items.filter((x) => x.name === '番茄')[0].quantity, 500)
  const confirmed = steward.dispatch('checkin_confirm', { date: '2026-12-24', consumed: [{ name: '鸡蛋', quantity: 4, unit: '个' }, { name: '番茄', quantity: 250, unit: 'g' }] })
  assert.equal(confirmed.data.record.status, 'confirmed')
  assert.equal(confirmed.data.record.source, 'user-confirmed')
  assert.equal(confirmed.data.record.consumed.length, 2)
  // 到期早的 2026-12-26 批次先扣完，再扣后续批次。
  const lots = confirmed.data.record.deductions.find((x) => x.name === '鸡蛋').consumedFrom
  assert.equal(lots.length, 2)
  assert.equal(lots[0].expiresAt, '2026-12-26')
  assert.equal(lots[0].quantity, 3)
  assert.equal(lots[1].quantity, 1)
  const inventory = steward.dispatch('inventory_list').data.items
  assert.equal(inventory.filter((x) => x.name === '鸡蛋').reduce((n, x) => n + x.quantity, 0), 1)
  assert.equal(inventory.find((x) => x.name === '番茄').quantity, 250)
  assert.throws(() => steward.dispatch('checkin_confirm', { date: '2026-12-24', consumed: [{ name: '鸡蛋', quantity: 1, unit: '个' }] }), /不会重复扣/)
  assert.equal(steward.dispatch('inventory_list').data.items.filter((x) => x.name === '鸡蛋').reduce((n, x) => n + x.quantity, 0), 1)
  d = steward.dispatch('dashboard').data
  assert.equal(d.checkins.pending, null)
  assert.equal(d.checkins.records[0].status, 'confirmed')
  steward.dispatch('checkin_plan_set', { date: '2026-12-23', items: [{ name: '鸡蛋', quantity: 1, unit: '个' }] })
  const skipped = steward.dispatch('checkin_skip', { date: '2026-12-23', reason: '外食' })
  assert.equal(skipped.data.record.status, 'skipped')
  assert.equal(steward.dispatch('inventory_list').data.items.filter((x) => x.name === '鸡蛋').reduce((n, x) => n + x.quantity, 0), 1)
  assert.throws(() => steward.dispatch('checkin_skip', { date: '2026-12-24' }), /已确认/)
})

test('工作用量三种计划：A 月参考进度、B 日/月双限、C 只算生效阶段，且不写入伙食预算', (t) => {
  const { steward, clock } = make(t, '2026-12-10T10:00:00+08:00')
  steward.dispatch('profile_update', { mode: 'work' })
  assert.equal(steward.dispatch('budget_status', { month: '2026-12' }).data.budget.spentCents, 0)
  let res = steward.dispatch('work_usage_review')
  assert.equal(res.data.review.available, false)
  // A：周期 11-26 至 12-26，共 30 天，已过 15 天；¥80 上限，已用 ¥30 应正常，预计 ¥60。
  steward.dispatch('work_usage_plan_set', { type: 'monthly_reference', unit: 'yuan', monthlyLimit: 80 })
  let rec = steward.dispatch('work_usage_record', { date: '2026-12-09', yuan: 30 })
  let r = rec.data.workReview
  assert.equal(r.available, true)
  assert.equal(r.period.elapsedDays, 15)
  assert.equal(r.used, 30)
  assert.equal(r.expectedToDate, 40)
  assert.equal(r.projected, 60)
  assert.equal(r.status, 'on-track')
  // 手记计入同一周期后超参考线；不写 transaction，预算仍为 0。
  r = steward.dispatch('work_usage_record', { yuan: 20 }).data.workReview
  assert.equal(r.used, 50)
  assert.equal(r.progressPercent, 62.5)
  assert.equal(r.status, 'watch')
  assert.equal(steward.dispatch('budget_status', { month: '2026-12' }).data.budget.spentCents, 0)
  // B：月 ¥80/日 ¥10，今天累加 ¥20（再加一笔）→ 日限先超。
  steward.dispatch('work_usage_plan_set', { type: 'daily_monthly', unit: 'yuan', monthlyLimit: 80, dailyLimit: 10 })
  const b = steward.dispatch('work_usage_record', { yuan: 20 }).data.workReview
  assert.equal(b.available, true)
  assert.equal(b.daily.used, 40)
  assert.equal(b.daily.status, 'over')
  assert.equal(b.status, 'over')
  assert.equal(b.trigger, 'day')
  assert.equal(steward.dispatch('profile_get').data.profile.workUsagePlanHistory.length, 1)
  // tokens 单位只接受整数。
  steward.dispatch('work_usage_plan_set', { type: 'monthly_reference', unit: 'tokens', monthlyLimit: 5000 })
  assert.throws(() => steward.dispatch('work_usage_record', { tokens: 1.5 }), /整数/)
  const tok = steward.dispatch('work_usage_record', { tokens: 1000, unit: 'tokens' }).data.workReview
  assert.equal(tok.unit, 'tokens')
  assert.equal(tok.used, 1000)
  // C：仅统计当前阶段时间窗；区间外用量不计入。
  clock.now = '2026-12-05T10:00:00+08:00'
  steward.dispatch('work_usage_plan_set', {
    type: 'stage', unit: 'yuan',
    stages: [
      { name: '做菜谱', startDate: '2026-12-01', endDate: '2026-12-16', limit: 25 },
      { name: '验收', startDate: '2026-12-16', endDate: '2026-12-26', limit: 20 },
    ],
  })
  const c1 = steward.dispatch('work_usage_record', { date: '2026-12-05', yuan: 10 }).data.workReview
  assert.equal(c1.stageName, '做菜谱')
  assert.equal(c1.period.days, 15)
  assert.equal(c1.period.elapsedDays, 5)
  assert.equal(c1.used, 10)
  assert.equal(c1.status, 'on-track')
  // 当前无生效阶段时明确不可用，不硬摊区间外。
  clock.now = '2026-12-27T10:00:00+08:00'
  const none = steward.dispatch('work_usage_review').data.review
  assert.equal(none.available, false)
  assert.match(none.reason, /无生效阶段/)
  // 暂停保留历史，当前计划清空。
  const paused = steward.dispatch('work_usage_plan_set', { pause: true })
  assert.equal(paused.data.profile.workUsagePlan, null)
  assert.ok(paused.data.profile.workUsagePlanHistory.length >= 4)
  assert.match(paused.data.profile.workUsagePlanHistory.at(-1).archiveReason, /paused/)
})

test('健康膳食：本地规则分三类，果汁不冒充水果，例外不算达标，默认关闭', (t) => {
  assert.equal(classifyFood('鸡蛋').includes('protein'), true)
  assert.equal(classifyFood('鸡毛菜').includes('vegetable'), true)
  assert.equal(classifyFood('番茄').includes('fruit'), false)
  assert.equal(classifyFood('苹果').includes('fruit'), true)
  assert.equal(classifyFood('果汁').includes('fruit'), false)
  assert.equal(classifyFood('鸡蛋果').includes('protein'), false)
  const good = healthCheck({ days: [{ date: '2026-12-27', ingredients: ['鸡蛋', '鸡毛菜', '苹果', '米饭'] }] })
  assert.equal(good.ok, true)
  assert.equal(good.days[0].ok, true)
  const missing = healthCheck({ days: [{ date: '2026-12-27', ingredients: ['米饭', '蜜橘'] }] })
  assert.equal(missing.ok, false)
  assert.deepEqual(missing.days[0].missing, ['vegetable', 'protein'])
  const excused = healthCheck({ days: [{ date: '2026-12-27', ingredients: ['蜜橘'], exception: '外食' }] })
  assert.equal(excused.days[0].excused, true)
  assert.equal(excused.days[0].ok, false)
  assert.equal(excused.ok, false)
  const { steward } = make(t)
  const preview = steward.dispatch('health_check', { days: [{ date: '2026-12-27', ingredients: ['蜜橘'] }] })
  assert.equal(preview.data.required, false)
  assert.equal(preview.data.ok, false)
  steward.dispatch('profile_update', { mode: 'mixed', healthMealMode: true })
  const required = steward.dispatch('health_check', { days: [{ date: '2026-12-27', ingredients: ['鸡蛋', '鸡毛菜', '苹果'] }] })
  assert.equal(required.data.required, true)
  assert.equal(required.data.ok, true)
  assert.throws(() => steward.dispatch('health_check', { days: [] }), /1–31/)
})

test('vNext 本地 HTTP 动作入口与客户端门面：混合模式五项可用，未授权动作拒绝', async (t) => {
  const { steward, options } = make(t)
  let handler
  const ctx = {
    tools: { register() {} },
    webServer: { register(route) { handler = route.handler; return () => {} } },
    get() { return undefined },
  }
  plugin.apply(ctx, { createSteward: () => new HomeSteward(options) })
  const call = async (method, url, body) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    req.method = method; req.url = url
    const out = { status: 0, body: '' }
    const res = { headersSent: false, statusCode: 0, setHeader() {}, end(v) { out.status = this.statusCode; out.body += String(v || '') } }
    await handler(req, res)
    return { status: out.status, json: JSON.parse(out.body) }
  }
  let res = await call('POST', '/api/bluefish-home-steward/profile', { mode: 'mixed', healthMealMode: true })
  assert.equal(res.status, 200)
  res = await call('POST', '/api/bluefish-home-steward/action', { action: 'work_usage_plan_set', payload: { type: 'monthly_reference', unit: 'yuan', monthlyLimit: 80 } })
  assert.equal(res.status, 200)
  assert.equal(res.json.data.profile.workUsagePlan.type, 'monthly_reference')
  res = await call('GET', '/api/bluefish-home-steward/dashboard?offset=0')
  assert.equal(res.json.profile.mode, 'mixed')
  assert.equal(res.json.checkins.available, true)
  assert.equal(res.json.healthMeal.enabled, true)
  assert.equal(res.json.workReview.available, false)
  res = await call('POST', '/api/bluefish-home-steward/action', { action: 'profile_update', payload: { mode: 'home' } })
  assert.equal(res.status, 403)
  const client = fs.readFileSync(path.join(process.cwd(), 'client.js'), 'utf8')
  for (const marker of ['v0.4', '每日消耗打卡', '工作用量计划', '健康膳食模式', 'monthly_reference', 'daily_monthly', '混合模式', '安装或更新后请完全重启']) assert.ok(client.includes(marker), `client missing ${marker}`)
})

test('reviewWorkUsage 无数据不编造；B 两个约束都展示；异常计划拒绝', () => {
  assert.equal(reviewWorkUsage(null, [], { today: '2026-12-27' }).available, false)
  const missing = reviewWorkUsage({ type: 'monthly_reference', unit: 'yuan', monthlyLimit: 80 }, [], { today: '2026-12-27' })
  assert.equal(missing.available, false)
  assert.match(missing.reason, /不会虚构/)
  const b = reviewWorkUsage({ type: 'daily_monthly', unit: 'yuan', dailyLimit: 10, monthlyLimit: 80 }, [{ date: '2026-12-25', unit: 'yuan', yuan: 5 }, { date: '2026-12-20', unit: 'yuan', yuan: 39 }, { date: '2026-12-25', unit: 'tokens', tokens: 999 }, { date: '2026-12-26', unit: 'yuan', yuan: 1000 }], { today: '2026-12-25', monthStartDay: 26 })
  assert.equal(b.daily.used, 5)
  assert.equal(b.monthly.used, 44)
  assert.equal(b.status, 'on-track')
  assert.ok(b.daily.limit === 10)
  const wrongUnit = reviewWorkUsage({ type: 'monthly_reference', unit: 'yuan', monthlyLimit: 80 }, [{ date: '2026-12-25', unit: 'tokens', tokens: 999 }], { today: '2026-12-25' })
  assert.equal(wrongUnit.available, false)
  const priorOnly = reviewWorkUsage({ type: 'monthly_reference', unit: 'yuan', monthlyLimit: 80 }, [{ date: '2026-11-20', unit: 'yuan', yuan: 5 }], { today: '2026-12-27' })
  assert.equal(priorOnly.available, false)
  const futureOnly = reviewWorkUsage({ type: 'monthly_reference', unit: 'yuan', monthlyLimit: 80 }, [{ date: '2026-12-28', unit: 'yuan', yuan: 5 }], { today: '2026-12-27' })
  assert.equal(futureOnly.available, false)
  const noStage = reviewWorkUsage({ type: 'stage', unit: 'yuan', stages: [{ name: '旧阶段', startDate: '2026-12-01', endDate: '2026-12-10', limit: 10 }] }, [{ date: '2026-12-05', unit: 'yuan', yuan: 3 }], { today: '2026-12-27' })
  assert.equal(noStage.available, false)
  const stageOnlyPrior = reviewWorkUsage({ type: 'stage', unit: 'yuan', stages: [{ name: '当前阶段', startDate: '2026-12-20', endDate: '2027-01-10', limit: 30 }] }, [{ date: '2026-12-05', unit: 'yuan', yuan: 3 }], { today: '2026-12-27' })
  assert.equal(stageOnlyPrior.available, false)
  const { steward } = make_mock_validator()
  assert.throws(() => steward.dispatch('profile_update', { mode: 'mixed', checkinSettings: { enabled: true, time: '25:00' } }), /HH:MM/)
  steward.dispatch('profile_update', { mode: 'work' })
  assert.throws(() => steward.dispatch('work_usage_plan_set', { type: 'stage', unit: 'yuan', stages: [{ name: 'a', startDate: '2026-12-01', endDate: '2026-12-10', limit: 1 }, { name: 'b', startDate: '2026-12-09', endDate: '2026-12-15', limit: 1 }] }), /不能重叠/)
})

// 一个独立的小对象只用来验证非法参数，不写任何真实用户数据。
function make_mock_validator() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-vnext-invalid-'))
  const steward = new HomeSteward({ dataFile: path.join(dir, 'data.json'), profileFile: path.join(dir, 'profile.json'), priceDbFile: path.join(dir, 'p.sqlite'), preferencesFile: path.join(dir, 'prefs.json'), now: () => new Date('2026-12-27T10:00:00+08:00') })
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} })
  return { steward }
}
