import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { createSteward } from './steward.js'
import { StewardError } from './money.js'

export const HELP = `鲸鱼小管家（本地离线）

用法：
  node bin/steward.js <action> ['JSON参数'] [--data 路径] [--price-db 路径] [--preferences 路径] [--now ISO时间]

常用动作：
  overview                         今日总览
  budget_set                       设月预算：{"totalYuan":80,"month":"2026-12"}
  budget_status                    查看月预算
  expense_add                      记支出：{"amountYuan":23.5,"category":"买菜","note":"..."}
  refund_add                       记退款：{"amountYuan":5,"category":"买菜"}
  inventory_add                    入库：{"name":"鸡蛋","quantity":6,"unit":"个","expiresAt":"2026-12-26","minQuantity":2}
  inventory_list                   查看库存
  inventory_consume                消耗：{"name":"鸡蛋","quantity":2,"unit":"个"}
  inventory_remove                 删除库存记录：{"id":"inv_xxx"}
  reminders                        到期/低库存/过期参考价提醒
  price_add                        记参考价：{"itemName":"番茄","platform":"叮咚","addressTag":"家","slot":"morning","priceMinYuan":5.9,"priceMaxYuan":7.9,"capturedAt":"2026-12-23T09:30:00+08:00"}
  price_list                       查参考价：{"itemName":"番茄"}
  price_backfill                   回填实付：{"id":"price_xxx","actualPriceYuan":6.8}
  recipe_add                       加菜谱：{"title":"番茄炒蛋","ingredients":[{"name":"番茄","quantity":2,"unit":"个"},{"name":"鸡蛋","quantity":3,"unit":"个"}],"steps":["..."],"source":"家常菜谱"}
  recipe_list                      查看菜谱
  recipe_search                    搜菜谱：{"query":"土豆","category":"素菜","source":"builtin","limit":10}
  recipe_remove                    删菜谱：{"id":"recipe_xxx"}
  recipe_suggest                   按库存推荐：{"limit":3,"maxMissing":2}
  shopping_add                     加待买：{"name":"番茄","quantity":2,"unit":"个","slot":"morning"}
  shopping_list                    查看采购清单：{"status":"open"}
  shopping_set_status              买完/放弃：{"id":"shop_xxx","status":"bought","actualPriceYuan":6.8,"addToInventory":true,"expiresAt":"2026-12-30"}

本地价格记忆（SQLite，零 API；与上面的 JSON 参考价快照并存）：
  price_memory_init                初始化 price_db.sqlite 两表并查看偏好文件状态
  price_memory_add                 手动追加观测：{"itemName":"仓鼠粮","variant":"侏儒","spec":"500g","platform":"jd","unit":"袋","price":29.9,"category":"packaged","capturedAt":"2026-12-22T23:00:00+08:00"}
  price_memory_query               先查本地未过期价/缺口：{"itemName":"仓鼠粮 侏儒 500g","platform":"jd"}
  price_memory_history             看某 item_key 的全部追加历史：{"itemName":"仓鼠粮 侏儒 500g"}
  price_memory_alias_add           登记别名：{"alias":"侏儒粮 500g","targetKey":"仓鼠粮|侏儒|500g"}
  preference_get                   读购买偏好：{"itemName":"仓鼠粮 侏儒 500g"}
  preference_list                  列出购买偏好文件

参数可省略时用 {} 或直接留空。预算/库存数据保存在 data/home-steward.json（可用 HOME_STEWARD_DATA 环境变量覆盖）；
SQLite 默认 data/price_db.sqlite（--price-db 或 HOME_STEWARD_PRICE_DB），偏好默认 data/purchase_preferences.json（--preferences 或 HOME_STEWARD_PREFERENCES）。
所有价格/库存都是你手动录入的本地参考，不连接叮咚或京东；请只写“家/公司”等地址别名，不写真实地址、电话、账号或 Cookie。`

function errorText(error) {
  const code = error instanceof StewardError ? error.code : 'UNEXPECTED'
  return `${JSON.stringify({ ok: false, error: { code, message: error.message } }, null, 2)}\n`
}

export function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        data: { type: 'string' },
        'price-db': { type: 'string' },
        preferences: { type: 'string' },
        now: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        compact: { type: 'boolean' },
      },
    })
    if (values.help || positionals.length === 0) {
      io.stdout.write(`${HELP}\n`)
      return 0
    }
    const action = positionals[0]
    let payload = {}
    if (positionals[1]) {
      const raw = positionals[1].startsWith('@') ? fs.readFileSync(positionals[1].slice(1), 'utf8') : positionals[1]
      try {
        payload = JSON.parse(raw)
      } catch (error) {
        if (error instanceof SyntaxError) {
          io.stderr.write(`${JSON.stringify({ ok: false, error: { code: 'INVALID_JSON', message: `JSON 参数无法解析：${error.message}` } }, null, 2)}\n`)
          return 1
        }
        throw error
      }
    }
    if (positionals.length > 2) {
      throw new StewardError('INVALID_ARGUMENT', '只能传一个 JSON 参数；请把多个字段放进同一个对象')
    }
    const now = values.now ? new Date(values.now) : undefined
    if (now && Number.isNaN(now.getTime())) throw new StewardError('INVALID_TIME', '--now 不是有效时间')
    const steward = createSteward({
      dataFile: values.data,
      priceDbFile: values['price-db'],
      preferencesFile: values.preferences,
      now: now ? () => now : undefined,
    })
    const result = steward.dispatch(action, payload)
    io.stdout.write(`${JSON.stringify(result, null, values.compact ? 0 : 2)}\n`)
    return 0
  } catch (error) {
    io.stderr.write(errorText(error))
    return 1
  }
}
