import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HomeSteward, createSteward } from '../src/steward.js'
import { dshUsageToRecords, fetchDeepSeekAccountBalance, loadCachedAccountBalance, loadDshUsageActivity, normalizeAccountBalance, saveCachedAccountBalance } from '../src/dsh-usage.js'

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-account-usage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function fixtureLedger(dir, todayUsage = 3.91545) {
  const file = path.join(dir, '.dshw-usage.json')
  fs.writeFileSync(file, JSON.stringify({
    date: '2026-12-27',
    lastBalance: 29.574158,
    todayUsage,
    history: {
      '2026-12-23': 7.408661,
      '2026-12-24': 6.315731,
      '2026-12-25': 13.975043,
      '2026-12-26': 16.612776,
      '2026-12-27': 1,
      'other-field': 999,
    },
  }))
  return file
}

test('账号消费只读：直接用 DeepSeek 账号账本今日金额，不从会话正文推算 token', (t) => {
  const dir = tempDir(t)
  const file = fixtureLedger(dir)
  const activity = loadDshUsageActivity(file)
  assert.equal(activity.available, true)
  assert.equal(activity.currency, 'CNY')
  assert.equal(activity.today, '2026-12-27')
  assert.equal(activity.todayYuan, 3.91545)
  assert.equal(activity.days.length, 5)
  assert.equal(activity.days[0].date, '2026-12-27')
  // history 里的今日旧值被账号账本的 todayUsage 覆盖，包含小管家当前自身消耗。
  assert.equal(activity.days[0].costYuan, 3.91545)
  assert.deepEqual(Object.keys(activity.days[0]).sort(), ['costYuan', 'date'])
  assert.equal(activity.days.some((day) => 'tokens' in day || 'requests' in day), false)
  const records = dshUsageToRecords(activity)
  assert.equal(records.length, 5)
  assert.ok(records.every((record) => record.unit === 'yuan' && record.yuan > 0 && record.source === 'dsh-auto-snapshot'))
  assert.equal(records.some((record) => record.unit === 'tokens'), false)
})

test('账号账本缺失或损坏时不虚构金额', (t) => {
  const dir = tempDir(t)
  const missing = loadDshUsageActivity(path.join(dir, 'missing.json'))
  assert.equal(missing.available, false)
  assert.match(missing.reason, /未找到/)
  const broken = path.join(dir, 'broken.json')
  fs.writeFileSync(broken, '{not json')
  const bad = loadDshUsageActivity(broken)
  assert.equal(bad.available, false)
  assert.match(bad.reason, /读取失败/)
  assert.deepEqual(dshUsageToRecords(bad), [])
})

test('工作用量计划直接用账号人民币金额复盘；含本轮且不改伙食账本和手动记录', (t) => {
  const dir = tempDir(t)
  const ledger = fixtureLedger(dir)
  const steward = new HomeSteward({
    dataFile: path.join(dir, 'data.json'),
    profileFile: path.join(dir, 'profile.json'),
    priceDbFile: path.join(dir, 'price.sqlite'),
    preferencesFile: path.join(dir, 'prefs.json'),
    dshUsageFile: ledger,
    now: () => new Date('2026-12-27T06:20:00+08:00'),
  })
  steward.dispatch('profile_update', { mode: 'work' })
  steward.dispatch('work_usage_plan_set', { type: 'monthly_reference', unit: 'yuan', monthlyLimit: 80 })
  const dashboard = steward.dispatch('dashboard').data
  assert.equal(dashboard.dshUsage.available, true)
  assert.equal(dashboard.dshUsage.todayYuan, 3.91545)
  const review = dashboard.workReview
  assert.equal(review.available, true)
  assert.equal(review.coverage, 'account-ledger')
  assert.equal(review.period.start, '2026-12-26')
  assert.equal(review.used, 20.53)
  assert.equal(review.remaining, 59.47)
  assert.equal(review.status, 'watch')
  // 账号金额只进入工作用量复盘，不写成家庭支出；手动/本地快照记录仍可用。
  assert.equal(steward.dispatch('budget_status', { month: '2026-12' }).data.budget.spentCents, 0)
  const manual = steward.dispatch('work_usage_record', { date: '2026-12-23', yuan: 1, note: '测试手记' }).data.record
  assert.equal(manual.source, 'manual')
})

test('插件默认入口自动启用账号账本读取，可用环境变量显式关闭', (t) => {
  const dir = tempDir(t)
  const oldHome = process.env.DSH_HOME
  const oldData = process.env.HOME_STEWARD_DATA
  const oldRead = process.env.HOME_STEWARD_READ_DSH_USAGE
  try {
    fs.mkdirSync(dir, { recursive: true })
    fixtureLedger(dir)
    process.env.DSH_HOME = dir
    process.env.HOME_STEWARD_DATA = path.join(dir, 'ledger.json')
    delete process.env.HOME_STEWARD_READ_DSH_USAGE
    const on = createSteward({ dataFile: path.join(dir, 'data.json'), profileFile: path.join(dir, 'profile.json'), now: () => new Date('2026-12-27T06:20:00+08:00') })
    assert.equal(on.dispatch('dashboard').data.dshUsage.available, true)
    process.env.HOME_STEWARD_READ_DSH_USAGE = '0'
    const off = createSteward({ dataFile: path.join(dir, 'data2.json'), profileFile: path.join(dir, 'profile2.json'), now: () => new Date('2026-12-27T06:20:00+08:00') })
    assert.equal(off.dispatch('dashboard').data.dshUsage.available, false)
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldHome
    if (oldData === undefined) delete process.env.HOME_STEWARD_DATA; else process.env.HOME_STEWARD_DATA = oldData
    if (oldRead === undefined) delete process.env.HOME_STEWARD_READ_DSH_USAGE; else process.env.HOME_STEWARD_READ_DSH_USAGE = oldRead
  }
})

test('页面有账号消费金额卡片，明确包含小管家自身并区分计划周期', () => {
  const client = fs.readFileSync(path.join(process.cwd(), 'client.js'), 'utf8')
  for (const marker of ['DeepSeek 账号消费', '今日 ${yuanText(account.todayYuan)}', '自动包含小管家当前会话自己的消耗', '不扫描聊天正文', '周期与单位不同', 'readApiJson', '小管家后台暂不可用', 'DeepSeek 账号余额', '刷新余额', '/account/balance/refresh', '刷新于']) {
    assert.ok(client.includes(marker), `client missing ${marker}`)
  }
})

test('账号余额刷新只取充值+赠金合计和人民币币种，不保留账号标识', () => {
  const balance = normalizeAccountBalance({
    status: 'ready',
    value: [{ currency: 'USD', balance: '99.00' }, { currency: 'CNY', balance: '10.50' }, { currency: 'CNY', balance: '2.25' }],
    bonusWallets: [{ currency: 'CNY', balance: '5.00' }],
    accountTag: 'must-not-persist',
    accessToken: 'must-not-persist',
  }, new Date('2026-12-27T06:55:00+08:00'))
  assert.deepEqual(balance, {
    available: true,
    source: 'DSH账号服务',
    currency: 'CNY',
    totalBalance: 17.75,
    rechargeBalance: 12.75,
    bonusBalance: 5,
    fetchedAt: '2026-12-26T22:55:00.000Z',
  })
  assert.equal(JSON.stringify(balance).includes('must-not-persist'), false)
})

test('账号余额接口未就绪或异常时返回原因而不是假余额', async () => {
  assert.equal(normalizeAccountBalance({ status: 'logged_out' }).available, false)
  assert.match(normalizeAccountBalance({ status: 'logged_out' }).reason, /未就绪/)
  const noService = await fetchDeepSeekAccountBalance(null)
  assert.equal(noService.available, false)
  assert.equal(noService.code, 'ACCOUNT_SERVICE_UNAVAILABLE')
  const failed = await fetchDeepSeekAccountBalance({ getBalance: async () => { throw new Error('network down') } })
  assert.equal(failed.available, false)
  assert.match(failed.reason, /账号余额刷新失败.*network down/)
})

test('刷新余额通过注入的 DSH 账号服务取数，并只把余额数字缓存给页面', async (t) => {
  const dir = tempDir(t)
  const cacheFile = path.join(dir, 'balance-cache.json')
  let request = null
  const account = {
    getBalance: async (input) => {
      request = input
      return { status: 'ready', value: [{ currency: 'CNY', balance: 20.25 }], bonusWallets: [{ currency: 'CNY', balance: 8.43 }], accountTag: 'private-id' }
    },
  }
  const live = await fetchDeepSeekAccountBalance(account, { version: 'test', locale: 'zh_CN', timezoneOffsetSeconds: 28800, now: new Date('2026-12-27T06:56:00+08:00') })
  assert.equal(live.available, true)
  assert.equal(live.totalBalance, 28.68)
  assert.deepEqual(request, { version: 'test', locale: 'zh_CN', timezoneOffsetSeconds: 28800 })
  assert.equal(saveCachedAccountBalance(cacheFile, live), true)
  const saved = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  assert.deepEqual(Object.keys(saved).sort(), ['bonusBalance', 'currency', 'fetchedAt', 'rechargeBalance', 'totalBalance', 'version'])
  assert.equal(fs.readFileSync(cacheFile, 'utf8').includes('private-id'), false)
  const cached = loadCachedAccountBalance(cacheFile)
  assert.equal(cached.available, true)
  assert.equal(cached.totalBalance, 28.68)
  assert.equal(cached.fetchedAt, '2026-12-26T22:56:00.000Z')
  const dashboard = new HomeSteward({
    dataFile: path.join(dir, 'data.json'),
    profileFile: path.join(dir, 'profile.json'),
    priceDbFile: path.join(dir, 'price.sqlite'),
    preferencesFile: path.join(dir, 'prefs.json'),
    dshUsageFile: null,
    accountBalanceFile: cacheFile,
  }).dispatch('dashboard').data
  assert.equal(dashboard.accountBalance.available, true)
  assert.equal(dashboard.accountBalance.totalBalance, 28.68)
})

test('余额缓存损坏时显示不可用，不用旧钱包数字冒充', (t) => {
  const dir = tempDir(t)
  const cacheFile = path.join(dir, 'balance-cache.json')
  fs.writeFileSync(cacheFile, '{broken')
  const bad = loadCachedAccountBalance(cacheFile)
  assert.equal(bad.available, false)
  assert.match(bad.reason, /读取失败/)
  const missing = loadCachedAccountBalance(path.join(dir, 'missing.json'))
  assert.equal(missing.available, false)
  assert.match(missing.reason, /尚未/)
})
