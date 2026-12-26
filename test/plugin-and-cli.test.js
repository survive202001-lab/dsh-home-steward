import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from '../lib/index.js'
import { HomeSteward } from '../src/steward.js'
import { loadHowToCookRecipes } from '../src/howtocook.js'
import { runCli } from '../src/cli.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('DSH 工具入口注册、调用与中止信号', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-steward-plugin-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  assert.equal(plugin.name, 'home-steward')
  assert.deepEqual(plugin.inject, ['tools', 'webServer'])
  let registered = null
  const ctx = { tools: { register(definition) { registered = definition } } }
  plugin.apply(ctx, {
    createSteward: () => new HomeSteward({ dataFile: path.join(dir, 'state.json'), now: () => new Date('2026-12-23T10:00:00+08:00'), builtInRecipes: loadHowToCookRecipes().recipes }),
  })
  assert.equal(registered.name, 'bluefish_home_steward_query')
  assert.equal(typeof registered.execute, 'function')
  assert.equal(registered.parameters.action.required, true)
  assert.ok(registered.parameters.action.enum.includes('overview'))
  assert.ok(registered.parameters.action.enum.includes('recipe_suggest'))
  assert.ok(registered.parameters.action.enum.includes('recipe_search'))
  const budget = await registered.execute({ action: 'budget_set', payload: { totalYuan: 80 } }, { signal: { aborted: false } })
  assert.equal(budget.ok, true)
  assert.equal(budget.data.budget.totalCents, 8000)
  const overview = await registered.execute({ action: 'overview' }, { signal: { aborted: false } })
  assert.equal(overview.ok, true)
  assert.match(overview.summary, /本月预算 ¥80\.00/)
  const recipes = await registered.execute({ action: 'recipe_search', payload: { query: '土豆', source: 'builtin', limit: 3 } }, { signal: { aborted: false } })
  assert.equal(recipes.ok, true)
  assert.ok(Array.isArray(recipes.data.recipes) && recipes.data.recipes.length >= 1)
  assert.ok(recipes.data.recipes.every((item) => item.source === 'HowToCook'))
  await assert.rejects(() => registered.execute({ action: 'overview' }, { signal: { aborted: true } }), /已取消/)
  await assert.rejects(() => registered.execute({ action: 'drop_database' }, { signal: { aborted: false } }), /未知动作/)
})

test('命令行帮助、记账后总览、错误 JSON 回执', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-steward-cli-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const data = path.join(dir, 'state.json')
  const run = (args) => {
    let stdout = ''
    let stderr = ''
    const status = runCli(args, { stdout: { write: (text) => { stdout += text } }, stderr: { write: (text) => { stderr += text } } })
    return { status, stdout, stderr }
  }
  const help = run(['--help'])
  assert.equal(help.status, 0)
  assert.match(help.stdout, /常用动作/)
  assert.match(help.stdout, /不连接叮咚或京东/)
  const budget = run(['budget_set', '{"totalYuan":80}', '--data', data, '--now', '2026-12-23T10:00:00+08:00'])
  assert.equal(budget.status, 0, budget.stderr)
  assert.equal(JSON.parse(budget.stdout).data.budget.totalCents, 8000)
  const spent = run(['expense_add', '{"amountYuan":23.5,"category":"买菜"}', '--data', data, '--now', '2026-12-23T10:00:00+08:00'])
  assert.equal(spent.status, 0, spent.stderr)
  const overview = run(['overview', '--data', data, '--now', '2026-12-23T10:00:00+08:00'])
  assert.equal(overview.status, 0, overview.stderr)
  assert.match(JSON.parse(overview.stdout).summary, /已花 ¥23\.50/)
  const bad = run(['expense_add', '{bad json', '--data', data])
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /INVALID_JSON/)
})
