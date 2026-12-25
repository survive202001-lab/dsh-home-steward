import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HomeSteward } from '../src/steward.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('拒绝疑似隐私/凭证字段且不落盘，addressTag 别名允许', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-steward-privacy-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dataFile = path.join(dir, 'state.json')
  const steward = new HomeSteward({ dataFile, now: () => new Date('2026-12-23T10:00:00+08:00') })
  for (const payload of [
    { address: '某市某路 1 号', itemName: '番茄', priceMinYuan: 5 },
    { phone: '13800000000', amountYuan: 10 },
    { nested: { Cookie: 'session=abc' }, amountYuan: 10 },
    { api_key: 'sk-test', title: '某菜', ingredients: [{ name: '番茄', quantity: 1, unit: '个' }] },
  ]) {
    assert.throws(() => steward.dispatch('expense_add', payload), (error) => error.code === 'PRIVACY_FIELD')
  }
  assert.equal(fs.existsSync(dataFile), false)
  const ok = steward.dispatch('price_add', {
    itemName: '番茄',
    platform: '叮咚',
    addressTag: '父母家',
    slot: 'night',
    priceMinYuan: 5.9,
  })
  assert.equal(ok.data.snapshot.addressTag, '父母家')
  assert.equal(ok.data.snapshot.slot, 'night')
})

test('首版插件无网络依赖、无自动抓取代码', () => {
  const files = [
    ...fs.readdirSync(path.join(root, 'src')).filter((name) => name.endsWith('.js')).map((name) => path.join(root, 'src', name)),
    path.join(root, 'lib', 'index.js'),
    path.join(root, 'bin', 'steward.js'),
  ]
  const forbidden = [
    /node:http\b/,
    /node:https\b/,
    /node:net\b/,
    /node:dgram\b/,
    /node:child_process\b/,
    /\bfetch\s*\(/,
    /XMLHttpRequest/,
    /new\s+WebSocket/,
    /puppeteer|playwright|selenium/i,
  ]
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8')
    for (const pattern of forbidden) {
      assert.equal(pattern.test(source), false, `${path.basename(file)} 命中禁止的网络/自动化模式 ${pattern}`)
    }
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.devDependencies, undefined)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
})
