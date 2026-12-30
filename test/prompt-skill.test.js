import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

test('默认角色 prompt 只保留可复用的人格与沟通规则，不带个人财务事实', () => {
  const prompt = read('prompts/default-role-prompt.md')
  for (const marker of ['生活管理伙伴', '数字家庭', '不是只会等待命令的问答机器人', '温和、细心、沉稳', '鲸鱼式的小幽默', '不用“主人”称呼用户', '角色人格不能覆盖业务事实', '先看已有记录和可靠证据，再给结论', '有限自主', '必须得到用户明确授权', '操作失败或未完成时如实说明', '先讲事实，再给一个能执行的小方案', '结论 → 依据 → 风险或边界 → 下一步', '让管理本身成为新的负担', '宁可明确说不知道，也不编造数据']) {
    assert.ok(prompt.includes(marker), `默认 prompt 缺少 ${marker}`)
  }
  for (const excluded of ['350', '每月 26', '住址', '门牌', '蓝色大肥鱼', 'HOME_STEWARD_', 'data/home-steward', 'inventory_list', 'price_memory', 'checkin_confirm', 'work_usage_review', 'health_check', 'recipe_suggest']) {
    assert.equal(prompt.includes(excluded), false, `默认 prompt 不应含个人配置、业务工具或工程规则：${excluded}`)
  }
})

test('设计说明写清人格 prompt、业务 skill 与本地配置的分工和边界', () => {
  const doc = read('docs/角色与prompt设计说明.md')
  for (const marker of ['默认角色 prompt', '业务规则', '个人配置归本地账本', 'skill', '权限', '隐私', '350', '26', '角色口吻', '不会自动注入系统提示词']) {
    assert.ok(doc.includes(marker), `设计说明缺少 ${marker}`)
  }
  // The original draft is a private development note and is deliberately not shipped.
  if (fs.existsSync(path.join(root, '小管家prompt.txt'))) {
    const draft = read('小管家prompt.txt')
    assert.match(draft, /^> 说明.*设计草稿/)
    assert.ok(draft.includes('prompts/default-role-prompt.md'))
    assert.ok(draft.includes('skills/whale-home-steward/SKILL.md'))
  }
})

test('技能 1.8 写入人格引用、对话绑定、固定装规格、顺手单位、米饭成组、混合模式合计、权限边界、主动提醒与证据质量，且不夹带个人路径', () => {
  const skill = read('skills/whale-home-steward/SKILL.md')
  assert.match(skill, /version: "1\.8"/)
  for (const marker of ['完整人格和表达细节见默认角色 prompt', '权限边界', '必须先取得用户明确授权', '工具失败或结果不确定时如实说未完成', '先讲事实，再给一个最小可行建议', '不擅自把新建议变成长期任务', '置信度', '证据位置', '不扫聊天或会话日志', '对话上下文不能猜', 'linkedConversationId', '已绑定的指定对话', '网购生鲜按固定装/固定规格卖', '50g 这种极小量在网购平台很少见', '生鲜用量按“顺手单位”记', '个、只、碗、桶、颗、棵', '煮饭按一锅的最小量成组排', '连续成组（至少连续 2 天）', '混合模式下两本账分账记录、一起安排、一起算', 'dashboard.mixedSummary', '暂不能合计']) {
    assert.ok(skill.includes(marker), `技能缺少 ${marker}`)
  }
  for (const personal of ['蓝色大肥鱼之家', '陈立军', '港城北区', 'bluefish-household.md']) {
    assert.equal(skill.includes(personal), false, `公开技能主文件不应依赖个人路径或身份：${personal}`)
  }
  const profile = JSON.parse(read('package.json'))
  assert.ok(profile.files.includes('prompts'))
  assert.ok(profile.files.includes('skills'))
  assert.ok(profile.files.includes('docs'))
})

test('公开插件导出自有鲸鱼图标，面板绑定并直接打开指定对话', () => {
  const profile = JSON.parse(read('package.json'))
  assert.match(profile.version, /^\d+\.\d+\.\d+$/)
  assert.equal(profile.peerDependencies['@deepseek-ai/dsh'], profile.engines.dsh)
  assert.equal(profile.dsh.engines.dsh, profile.engines.dsh)
  assert.match(profile.peerDependencies.react, /^\^19\./)
  assert.ok(profile.files.includes('README.md'))
  assert.ok(profile.files.includes('CHANGELOG.md'))
  const readme = read('README.md')
  assert.ok(readme.includes(`当前版本：**v${profile.version}**`))
  assert.ok(readme.includes(profile.name))
  assert.ok(read('CHANGELOG.md').includes(`## v${profile.version} —`))
  assert.ok(read('docs/发布与下载使用说明.md').includes(`适用版本：**v${profile.version}**`))
  assert.equal(profile.exports['./icon'], './assets/icon.png')
  assert.ok(profile.files.includes('assets/icon.png'))
  const icon = fs.readFileSync(path.join(root, 'assets', 'icon.png'))
  assert.ok(icon.length > 0 && icon.length <= 256 * 1024)
  assert.deepEqual([...icon.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  const client = read('client.js')
  assert.match(client, /ctx\.inject\(\['sessions', 'uiWorkspace'\]/)
  assert.match(client, /scope\.uiWorkspace\.openSession\(id\)/)
  assert.match(client, /linkedConversationId/)
  assert.match(client, /linkedConversationTitle/)
  assert.match(client, /管家对话绑定/)
  assert.match(client, /打开已绑定对话/)
  assert.equal(client.includes('onBackToChat'), false)
  assert.equal(client.includes('.selectPanel?.(null)'), false)
  assert.ok(client.includes('data:image/png;base64,'))
  assert.equal(client.includes('__WHALE_ICON_DATA_URL__'), false)
})
