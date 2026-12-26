window.__ModuleLoader__.load({
  id: '@bluefish/dsh-home-steward',
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useMemo } = React
    const h = React.createElement
    const PANEL_ID = 'bluefish-home-steward'
    const API = '/api/bluefish-home-steward'
    const CSS = `
    .bfs-root{--bfs-bg:#f7fbfb;--bfs-card:#fff;--bfs-ink:#16343a;--bfs-sub:#5e7a80;--bfs-line:#d8e8e8;--bfs-accent:#087f8c;--bfs-soft:#e9f6f5;min-height:100%;background:var(--bfs-bg);color:var(--bfs-ink);font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif;overflow:auto;box-sizing:border-box}
    .bfs-root *{box-sizing:border-box}.bfs-inner{max-width:1280px;margin:0 auto;padding:28px 24px 56px}
    .bfs-hero{display:flex;gap:18px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:18px}
    .bfs-brand{display:flex;gap:14px;align-items:center}.bfs-logo{width:54px;height:54px;border-radius:17px;background:linear-gradient(145deg,#26b6b0,#087f8c);display:grid;place-items:center;color:#fff;box-shadow:0 8px 24px #087f8c33}
    .bfs-title{font-size:26px;font-weight:800;letter-spacing:.04em;margin:0}.bfs-tag{font-size:13px;color:var(--bfs-sub);margin-top:4px}
    .bfs-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.bfs-modes{display:flex;background:#e6f0f0;padding:4px;border-radius:14px;gap:3px}.bfs-mode{border:0;background:transparent;padding:8px 16px;border-radius:10px;color:#4e6b70;font-weight:700;cursor:pointer;font-size:14px}.bfs-mode.on{background:#fff;color:#076d78;box-shadow:0 2px 8px #123e4420}.bfs-mode:disabled{opacity:.55;cursor:wait}
    .bfs-grid{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(290px,.95fr);gap:18px;align-items:start}@media(max-width:900px){.bfs-grid{grid-template-columns:1fr}.bfs-inner{padding:20px 14px 40px}}
    .bfs-card{background:var(--bfs-card);border:1px solid var(--bfs-line);border-radius:18px;padding:18px;box-shadow:0 6px 22px #173e440a;margin-bottom:18px}
    .bfs-cardhead{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}.bfs-cardtitle{font-size:17px;font-weight:800;margin:0}.bfs-sub{font-size:12px;color:var(--bfs-sub);line-height:1.65}.bfs-pill{display:inline-flex;align-items:center;gap:5px;background:var(--bfs-soft);color:#0b6d77;font-size:12px;padding:4px 10px;border-radius:999px;font-weight:700}.bfs-pill.warn{background:#fff1dd;color:#985a08}.bfs-pill.bad{background:#ffe8e6;color:#a83a2c}
    .bfs-error{border:1px solid #efb6ad;background:#fff3f1;color:#9a3224;border-radius:14px;padding:12px 14px;margin-bottom:14px;display:flex;justify-content:space-between;gap:12px;align-items:center}.bfs-btn{border:1px solid var(--bfs-line);background:#fff;color:var(--bfs-ink);padding:7px 12px;border-radius:10px;cursor:pointer;font-weight:700;font-size:13px}.bfs-btn:hover{border-color:#8fc8ca;background:#f4fbfa}.bfs-btn.primary{background:var(--bfs-accent);border-color:var(--bfs-accent);color:#fff}.bfs-btn:disabled{opacity:.5;cursor:not-allowed}
    .bfs-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:14px}@media(max-width:650px){.bfs-stats{grid-template-columns:repeat(2,1fr)}}
    .bfs-stat{background:#f5faf9;border:1px solid #e0eded;border-radius:13px;padding:10px 12px}.bfs-stat b{display:block;font-size:20px;color:#086d78}.bfs-stat span{font-size:12px;color:var(--bfs-sub)}
    .bfs-cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:7px}.bfs-wd{text-align:center;color:#7a9397;font-size:11px;font-weight:700;padding-bottom:2px}.bfs-blank{aspect-ratio:1.25}.bfs-day{border:1px solid #e1eeee;border-radius:11px;min-height:54px;padding:6px 7px;background:#f8fcfc;cursor:pointer;display:flex;flex-direction:column;justify-content:space-between;transition:transform .12s,border-color .12s;color:#32545a;text-align:left}.bfs-day:hover{transform:translateY(-1px);border-color:#6dbdc1}.bfs-day.selected{outline:2px solid #0a8a96;outline-offset:1px}.bfs-day.l1{background:#d9f2ef;border-color:#a8ddda}.bfs-day.l2{background:#aee5df;border-color:#7fd1ca}.bfs-day.l3{background:#57c4bf;border-color:#35aaa6;color:#073e43}.bfs-day.l4{background:#128c96;border-color:#08747d;color:#fff}.bfs-day .num{font-weight:800;font-size:13px}.bfs-day .cnt{font-size:11px;opacity:.85}.bfs-day .dot{width:5px;height:5px;border-radius:50%;background:currentColor;opacity:.65}
    .bfs-legend{display:flex;gap:6px;align-items:center;font-size:11px;color:var(--bfs-sub)}.bfs-swatch{width:13px;height:13px;border-radius:4px;display:inline-block}.bfs-activity{display:grid;gap:7px;margin-top:12px;max-height:210px;overflow:auto}.bfs-event{padding:9px 11px;border-radius:11px;background:#f5faf9;border-left:3px solid #51b8b7;font-size:13px;line-height:1.55}.bfs-empty{color:#799398;font-size:13px;padding:14px;background:#f7fbfb;border-radius:12px;text-align:center}
    .bfs-list{display:grid;gap:7px}.bfs-item{padding:9px 10px;border-radius:11px;background:#f7fbfb;border:1px solid #e5efef;font-size:13px;line-height:1.45}.bfs-item b{font-size:13px}.bfs-item small{display:block;color:var(--bfs-sub);margin-top:2px}.bfs-badge{font-size:11px;background:#edf7f7;color:#286d76;border-radius:999px;padding:2px 7px;margin-left:5px}
    .bfs-form{display:grid;gap:11px}.bfs-label{display:grid;gap:5px;font-size:13px;font-weight:700}.bfs-input,.bfs-text{width:100%;border:1px solid #cddfe0;border-radius:10px;padding:9px 10px;font:inherit;color:var(--bfs-ink);background:#fbfefe}.bfs-text{min-height:72px;resize:vertical;line-height:1.55;font-weight:400}.bfs-hint{font-weight:400;color:var(--bfs-sub);font-size:11px;line-height:1.55}.bfs-hr{height:1px;background:var(--bfs-line);margin:6px 0}.bfs-actions{display:flex;justify-content:flex-end;gap:8px;align-items:center}.bfs-saving{font-size:12px;color:var(--bfs-sub)}.bfs-two{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:600px){.bfs-two{grid-template-columns:1fr}}
    .bfs-footer{margin-top:8px;color:#80999d;font-size:11px;text-align:center;line-height:1.7}.bfs-loading{padding:60px 20px;text-align:center;color:#56787e}.bfs-spin{display:inline-block;width:24px;height:24px;border:3px solid #c7e5e7;border-top-color:#07818d;border-radius:50%;animation:bfs-rot .8s linear infinite;vertical-align:middle;margin-right:8px}@keyframes bfs-rot{to{transform:rotate(360deg)}}
    `
    const WEEK = ['一', '二', '三', '四', '五', '六', '日']
    const draftFrom = (p) => ({
      monthStartDay: String(p.monthStartDay), rolePrompt: p.rolePrompt, daily: p.preferences.daily, work: p.preferences.work, interests: p.preferences.interests,
      checkinEnabled: p.checkinSettings?.enabled !== false, checkinTime: p.checkinSettings?.time || '09:00', healthMealMode: p.healthMealMode === true,
      usageType: p.workUsagePlan?.type || 'monthly_reference', usageUnit: p.workUsagePlan?.unit || 'yuan',
      usageMonthlyLimit: String(p.workUsagePlan?.monthlyLimit ?? 80), usageDailyLimit: String(p.workUsagePlan?.dailyLimit ?? 30),
      usageStages: (p.workUsagePlan?.stages || []).map((s) => `${s.name}|${s.startDate}|${s.endDate}|${s.limit}|${s.note || ''}`).join('\n'),
    })
    const MODE_INFO = {
      home: { icon: '🏠', label: '居家模式', hint: '库存、菜谱、采购和预算联动；只记录日常生活偏好。', done: '已切到居家模式' },
      work: { icon: '💼', label: '工作模式', hint: '不启用冰箱库存；账本与采购仍可查看，工作偏好单独保存。', done: '已切到工作模式：库存操作已停用，账本和任务照常保留' },
      mixed: { icon: '🧩', label: '混合模式', hint: '居家库存、菜谱、采购与工作安排同时启用；日常偏好和工作偏好都可使用。', done: '已切到混合模式：居家库存与工作安排都启用' },
    }
    function Logo() {
      return h('svg', { width: 34, height: 34, viewBox: '0 0 64 64', fill: 'none' }, h('path', { d: 'M9 37c2-15 12-24 26-24 10 0 17 5 20 14 4-1 7-4 9-8 2 8-1 14-7 18-4 11-14 18-28 16C17 51 9 45 9 37Z', fill: '#fff' }), h('circle', { cx: 29, cy: 31, r: 3.2, fill: '#087f8c' }), h('path', { d: 'M24 40c5 4 12 4 18 1', stroke: '#087f8c', strokeWidth: 3.2, strokeLinecap: 'round' }))
    }
    function StewardPage() {
      const [data, setData] = useState(null)
      const [offset, setOffset] = useState(0)
      const [reloadKey, setReloadKey] = useState(0)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [saving, setSaving] = useState(false)
      const [notice, setNotice] = useState('')
      const [selectedDate, setSelectedDate] = useState('')
      const [draft, setDraft] = useState(null)
      const load = () => {
        setLoading(true); setError('')
        fetch(`${API}/dashboard?offset=${offset}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
          .then(async (r) => { const body = await r.json(); if (!r.ok || !body.ok) throw new Error(body.error?.message || `请求失败（HTTP ${r.status}）`); return body })
          .then((body) => { setData(body); setDraft(draftFrom(body.profile)); setNotice('') })
          .catch((e) => setError(e.message || String(e))).finally(() => setLoading(false))
      }
      useEffect(load, [offset, reloadKey])
      useEffect(() => { if (data) setSelectedDate(data.heatmap.some((d) => d.date === selectedDate) ? selectedDate : (data.heatmap.find((d) => d.date === data.today) || data.heatmap[0])?.date || '') }, [data])
      const save = async (patch, done = '已保存') => {
        setSaving(true); setError(''); setNotice('')
        try {
          const r = await fetch(`${API}/profile`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
          const body = await r.json(); if (!r.ok || !body.ok) throw new Error(body.error?.message || `保存失败（HTTP ${r.status}）`)
          setDraft(draftFrom(body.data.profile)); setNotice(done); setReloadKey((n) => n + 1)
        } catch (e) { setError(e.message || String(e)) } finally { setSaving(false) }
      }
      const changeMode = (mode) => { if (data && data.profile.mode !== mode && !saving) save({ mode }, (MODE_INFO[mode] || MODE_INFO.home).done) }
      const saveForm = () => {
        const day = Number(draft.monthStartDay)
        if (!Number.isInteger(day) || day < 1 || day > 31) { setError('每月起始日请输入 1–31 的整数'); return }
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(draft.checkinTime)) { setError('打卡提醒时间请输入 HH:MM（24 小时制）'); return }
        const patch = { monthStartDay: day, rolePrompt: draft.rolePrompt, preferences: { daily: draft.daily, work: draft.work, interests: draft.interests } }
        if (data.profile.mode !== 'work') {
          patch.checkinSettings = { enabled: draft.checkinEnabled === true, time: draft.checkinTime }
          patch.healthMealMode = draft.healthMealMode === true
        }
        save(patch, '已保存设置')
      }
      const callAction = async (action, payload, done) => {
        setSaving(true); setError(''); setNotice('')
        try {
          const r = await fetch(`${API}/action`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, payload }) })
          const body = await r.json(); if (!r.ok || !body.ok) throw new Error(body.error?.message || `操作失败（HTTP ${r.status}）`)
          setNotice(done || body.summary || '已保存'); setReloadKey((n) => n + 1)
        } catch (e) { setError(e.message || String(e)) } finally { setSaving(false) }
      }
      const saveWorkPlan = () => {
        const unit = draft.usageUnit === 'tokens' ? 'tokens' : 'yuan'
        const plan = { type: draft.usageType, unit }
        if (draft.usageType === 'monthly_reference' || draft.usageType === 'daily_monthly') plan.monthlyLimit = Number(draft.usageMonthlyLimit)
        if (draft.usageType === 'daily_monthly') plan.dailyLimit = Number(draft.usageDailyLimit)
        if (draft.usageType === 'stage') {
          const lines = String(draft.usageStages || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
          if (!lines.length) { setError('阶段计划至少要写一行：名称|开始日期|结束日期|上限|备注（备注可空）'); return }
          plan.stages = lines.map((line, i) => {
            const [name, startDate, endDate, limit, ...rest] = line.split('|').map((x) => x.trim())
            return { id: `stage_${i + 1}`, name: name || `阶段 ${i + 1}`, startDate, endDate, limit: Number(limit), note: rest.join('|') }
          })
        }
        callAction('work_usage_plan_set', { plan }, '工作用量计划已保存；历史计划保留。')
      }
      if (!data && loading) return h('div', { className: 'bfs-root' }, h('style', null, CSS), h('div', { className: 'bfs-inner bfs-loading' }, h('span', { className: 'bfs-spin' }), '正在读取本地小管家…'))
      const head = h('div', { className: 'bfs-hero' },
        h('div', { className: 'bfs-brand' }, h('div', { className: 'bfs-logo' }, h(Logo)), h('div', null, h('h1', { className: 'bfs-title' }, '鲸鱼小管家'), h('div', { className: 'bfs-tag' }, '居家有烟火，工作有节奏。记录都在本机。'))),
        data ? h('div', { className: 'bfs-modes', role: 'group', 'aria-label': '小管家模式' },
          h('button', { className: `bfs-mode ${data.profile.mode === 'home' ? 'on' : ''}`, disabled: saving, onClick: () => changeMode('home'), title: '居家模式：启用冰箱库存、买菜预算、菜谱与采购' }, '🏠 居家模式'),
          h('button', { className: `bfs-mode ${data.profile.mode === 'work' ? 'on' : ''}`, disabled: saving, onClick: () => changeMode('work'), title: '工作模式：专注预算、任务与工作偏好，不启用冰箱库存' }, '💼 工作模式'),
          h('button', { className: `bfs-mode ${data.profile.mode === 'mixed' ? 'on' : ''}`, disabled: saving, onClick: () => changeMode('mixed'), title: '混合模式：居家库存、菜谱、采购与工作安排同时启用' }, '🧩 混合模式')) : null)
      if (!data) return h('div', { className: 'bfs-root' }, h('style', null, CSS), h('div', { className: 'bfs-inner' }, head, h('div', { className: 'bfs-error' }, h('span', null, error || '读取失败'), h('button', { className: 'bfs-btn', onClick: load }, '重试'))))
      const { profile, period, heatmap, budget, inventory, alerts, schedule } = data
      const stockEnabled = profile.mode !== 'work'
      const modeInfo = MODE_INFO[profile.mode] || MODE_INFO.home
      const day = heatmap.find((d) => d.date === selectedDate) || heatmap[0]
      const selectedEvents = day ? day.events : []
      const cells = []
      const first = heatmap.length ? (heatmap[0].weekday + 6) % 7 : 0
      for (let i = 0; i < first; i++) cells.push(h('div', { key: `blank${i}`, className: 'bfs-blank' }))
      for (const d of heatmap) cells.push(h('button', { key: d.date, type: 'button', onClick: () => setSelectedDate(d.date), className: `bfs-day l${d.level} ${d.date === selectedDate ? 'selected' : ''}`, title: `${d.date}：${d.count} 条记录`, 'aria-label': `${d.date}，${d.count} 条记录` }, h('span', { className: 'num' }, String(Number(d.date.slice(8)))), h('span', { className: 'cnt' }, d.count ? `${d.count} 条` : '·')))
      const legend = h('div', { className: 'bfs-legend' }, '少', ...[0, 1, 2, 3, 4].map((i) => h('span', { key: i, className: `bfs-swatch ${i ? `bfs-day l${i}` : ''}`, style: i ? { background: ['', '#d9f2ef', '#aee5df', '#57c4bf', '#128c96'][i] } : { background: '#f0f6f6', border: '1px solid #dceaea' } })), '多')
      const budgetText = budget.budgetSet ? `预算 ${budget.totalText} · 已花 ${budget.spentText} · ${budget.overBudget ? `超支 ${budget.overByCents / 100} 元` : `剩余 ${budget.remainingText}`}` : `本月已花 ${budget.spentText} · 尚未设置预算`
      const eventList = selectedEvents.length ? selectedEvents.map((e, i) => h('div', { key: `${e.type}-${i}`, className: 'bfs-event' }, e.label)) : h('div', { className: 'bfs-empty' }, `${selectedDate} 没有记录。` )
      const stockRows = inventory.length ? inventory.map((it) => h('div', { key: it.id, className: 'bfs-item' }, h('b', null, it.name), `　${it.quantity}${it.unit}`, it.expiresAt ? h('span', { className: `bfs-pill ${alerts.expired.some((x) => x.id === it.id) ? 'bad' : alerts.expiring.some((x) => x.id === it.id) ? 'warn' : ''}` }, `到期 ${it.expiresAt}`) : null, it.location ? h('small', null, it.location) : null)) : h('div', { className: 'bfs-empty' }, !stockEnabled ? '工作模式不启用冰箱库存。' : '冰箱里还没有登记库存。')
      const tasks = schedule?.tasks || []
      const usageText = (unit, value) => unit === 'tokens' ? `${Math.round(Number(value || 0)).toLocaleString('zh-CN')} tokens` : `¥${Number(value || 0).toFixed(2)}`
      const pendingCheckin = data.checkins?.pending || null
      const checkinCard = stockEnabled ? h('div', { className: 'bfs-card' },
        h('div', { className: 'bfs-cardhead' }, h('h2', { className: 'bfs-cardtitle' }, '🍽️ 每日消耗打卡'), h('span', { className: `bfs-pill ${pendingCheckin ? 'warn' : ''}` }, pendingCheckin ? `${pendingCheckin.date} 待确认` : '昨日已处理')),
        pendingCheckin
          ? h('div', { className: 'bfs-form' },
              h('div', { className: 'bfs-item' }, h('b', null, pendingCheckin.date),
                h('small', null, pendingCheckin.planned?.length ? `计划食材：${pendingCheckin.planned.map((x) => `${x.name} ${x.quantity}${x.unit}`).join('、')}` : '没有结构化计划；请按实际吃过的食物确认，不会猜测或自动扣库存。')),
              h('div', { className: 'bfs-row' },
                pendingCheckin.planned?.length ? h('button', { className: 'bfs-btn primary', disabled: saving, onClick: () => callAction('checkin_confirm', { date: pendingCheckin.date, consumed: pendingCheckin.planned }, `已确认 ${pendingCheckin.date} 消耗并扣减库存。`) }, '按计划确认并扣库存') : null,
                h('button', { className: 'bfs-btn', disabled: saving, onClick: () => callAction('checkin_skip', { date: pendingCheckin.date, reason: '页面上选择跳过' }, `已跳过 ${pendingCheckin.date} 打卡，不扣库存。`) }, '昨天没吃/跳过'),
                h('span', { className: 'bfs-hint' }, pendingCheckin.planned?.length ? '只扣一次；变菜或外食请直接告诉小管家实际数量。' : '可在对话里说“昨天吃了什么”，由小管家记录并二次确认。')))
          : h('div', { className: 'bfs-empty' }, `${data.checkins?.yesterday || '昨天'} 已完成确认或跳过；未确认的记录不会自动扣库存。`)) : null
      const healthOn = data.healthMeal?.available && data.healthMeal?.enabled
      const healthCard = stockEnabled ? h('div', { className: 'bfs-card' },
        h('div', { className: 'bfs-cardhead' }, h('h2', { className: 'bfs-cardtitle' }, '🥗 健康膳食模式'), h('span', { className: `bfs-pill ${healthOn ? '' : 'warn'}` }, healthOn ? '已开启' : '未开启')),
        h('div', { className: 'bfs-item' }, h('b', null, '蔬菜 · 蛋白质 · 水果'), h('small', null, healthOn ? '新排或调整餐单时检查三类是否每天都有；生病、外食等可备注例外，例外不算达标。' : '默认关闭；可在下方“周期、角色与偏好”里开启，只影响以后新排或调整的餐单。'))) : null
      const workPlan = profile.workUsagePlan
      const workReview = data.workReview || { available: false, reason: '尚未取得用量数据。' }
      const PLAN_OPTIONS = [['monthly_reference', 'A · 月度总上限 + 每日参考'], ['daily_monthly', 'B · 每日上限 + 月度上限'], ['stage', 'C · 项目／任务阶段预算']]
      const workCard = !stockEnabled || profile.mode === 'mixed' ? h('div', { className: 'bfs-card' },
        h('div', { className: 'bfs-cardhead' }, h('h2', { className: 'bfs-cardtitle' }, '💼 工作用量计划'), h('span', { className: `bfs-pill ${workReview.status === 'over' ? 'bad' : workReview.status === 'watch' ? 'warn' : ''}` }, workPlan ? (workReview.statusLabel || '已设计划') : '未设置')),
        h('div', { className: 'bfs-sub', style: { marginBottom: 9 } }, '工作用量与家庭伙食分账；只读用量数，不读聊天正文、不上传、不调用模型。'),
        workPlan ? h('div', { className: 'bfs-item' }, h('b', null, PLAN_OPTIONS.find((x) => x[0] === workPlan.type)?.[1] || workPlan.type), h('small', null, workReview.available ? workReview.summary : workReview.reason),
          workReview.available ? h('small', null, `已用 ${usageText(workReview.unit, workReview.used)} · 剩余 ${usageText(workReview.unit, workReview.remaining)} · 进度 ${workReview.progressPercent}% / 时间 ${workReview.timeProgressPercent}% · 预计期末 ${usageText(workReview.unit, workReview.projected)} · 来源：${workReview.coverage === 'local-snapshot' ? '本地用量快照' : '已记录用量，未记录日不计入'}`) : null) : h('div', { className: 'bfs-empty' }, '选一种计划开始；读取不到可信数据时只显示不可用，不虚构金额。'),
        draft ? h('div', { className: 'bfs-form', style: { marginTop: 10 } },
          h('div', { className: 'bfs-two' },
            h('label', { className: 'bfs-label' }, '计划类型', h('select', { className: 'bfs-input', value: draft.usageType, onChange: (e) => setDraft({ ...draft, usageType: e.target.value }) }, ...PLAN_OPTIONS.map(([v, l]) => h('option', { key: v, value: v }, l)))),
            h('label', { className: 'bfs-label' }, '计量单位', h('select', { className: 'bfs-input', value: draft.usageUnit, onChange: (e) => setDraft({ ...draft, usageUnit: e.target.value }) }, h('option', { value: 'yuan' }, '人民币元（¥）'), h('option', { value: 'tokens' }, 'tokens（token 数）')))),
          draft.usageType !== 'stage' ? h('label', { className: 'bfs-label' }, draft.usageType === 'daily_monthly' ? '月度总上限' : '月度总上限（默认参考 ¥80）', h('input', { className: 'bfs-input', type: 'number', min: 0, step: draft.usageUnit === 'tokens' ? 1 : 0.01, value: draft.usageMonthlyLimit, onChange: (e) => setDraft({ ...draft, usageMonthlyLimit: e.target.value }) })) : null,
          draft.usageType === 'daily_monthly' ? h('label', { className: 'bfs-label' }, '每日上限', h('input', { className: 'bfs-input', type: 'number', min: 0, step: draft.usageUnit === 'tokens' ? 1 : 0.01, value: draft.usageDailyLimit, onChange: (e) => setDraft({ ...draft, usageDailyLimit: e.target.value }) })) : null,
          draft.usageType === 'stage' ? h('label', { className: 'bfs-label' }, '阶段列表（每行：名称|开始日期|结束日期|上限|备注可空）', h('textarea', { className: 'bfs-text', value: draft.usageStages, placeholder: '整理菜谱库|2026-12-26|2027-01-05|20|例如这样填', onChange: (e) => setDraft({ ...draft, usageStages: e.target.value }) }), h('span', { className: 'bfs-hint' }, '日期格式 YYYY-MM-DD，结束日期不含当天；阶段时间不能重叠。只统计匹配阶段内的记录。')) : null,
          h('div', { className: 'bfs-actions' }, workPlan ? h('button', { className: 'bfs-btn', disabled: saving, onClick: () => callAction('work_usage_plan_set', { pause: true }, '已暂停工作用量计划；历史计划保留。') }, '暂停当前计划') : null, h('button', { className: 'bfs-btn primary', disabled: saving, onClick: saveWorkPlan }, workPlan ? '切换/更新计划' : '保存用量计划'))) : null) : null
      return h('div', { className: 'bfs-root' }, h('style', null, CSS), h('div', { className: 'bfs-inner' },
        head,
        error ? h('div', { className: 'bfs-error' }, h('span', null, error), h('button', { className: 'bfs-btn', onClick: load }, '重试')) : null,
        notice ? h('div', { style: { background: '#eaf8f3', color: '#176b54', padding: '10px 14px', borderRadius: 12, marginBottom: 14, fontSize: 13 } }, notice) : null,
        h('div', { className: 'bfs-grid' },
          h('div', null,
            h('div', { className: 'bfs-card' },
              h('div', { className: 'bfs-cardhead' }, h('div', null, h('h2', { className: 'bfs-cardtitle' }, '每日活动热力图'), h('div', { className: 'bfs-sub' }, `${period.label} · 每月从 ${profile.monthStartDay} 日起算`)), h('div', { className: 'bfs-row' }, h('button', { className: 'bfs-btn', onClick: () => { setSelectedDate(''); setOffset(period.prevOffset) } }, '← 上一周期'), h('button', { className: 'bfs-btn', onClick: () => { setSelectedDate(''); setOffset(0) } }, '本周期'), h('button', { className: 'bfs-btn', onClick: () => { setSelectedDate(''); setOffset(period.nextOffset) } }, '下一周期 →'))),
              h('div', { className: 'bfs-cal' }, ...WEEK.map((w) => h('div', { key: w, className: 'bfs-wd' }, w)), ...cells),
              h('div', { className: 'bfs-cardhead', style: { marginTop: 14, marginBottom: 0 } }, legend, h('span', { className: 'bfs-sub' }, `${data.activeDays} 天有记录 · 共 ${data.totalActions} 条活动`)),
              h('div', { className: 'bfs-stats' }, h('div', { className: 'bfs-stat' }, h('b', null, data.activeDays), h('span', null, '有记录的天数')), h('div', { className: 'bfs-stat' }, h('b', null, data.totalActions), h('span', null, '本地活动条数')), h('div', { className: 'bfs-stat' }, h('b', null, data.shoppingOpen.length), h('span', null, '待采购条目')), h('div', { className: 'bfs-stat' }, h('b', null, data.recipeCount), h('span', null, '已存菜谱'))),
              h('div', { className: 'bfs-hr' }),
              h('div', { className: 'bfs-cardhead', style: { marginBottom: 7 } }, h('h3', { style: { margin: 0, fontSize: 14 } }, `${selectedDate} 做了什么`), h('span', { className: 'bfs-sub' }, `点击任意日期查看当天记录`)),
              h('div', { className: 'bfs-activity' }, eventList)),
            h('div', { className: 'bfs-card' },
              h('div', { className: 'bfs-cardhead' }, h('h2', { className: 'bfs-cardtitle' }, stockEnabled ? '🧊 冰箱现有库存' : '🧊 库存（工作模式已停用）'), stockEnabled ? h('span', { className: 'bfs-pill' }, `${inventory.length} 项`) : null),
              h('div', { className: 'bfs-list' }, stockRows),
              stockEnabled && (alerts.expired.length || alerts.expiring.length || alerts.lowStock.length) ? h('div', { className: 'bfs-sub', style: { marginTop: 10 } }, `提醒：过期 ${alerts.expired.length} · 临期 ${alerts.expiring.length} · 低库存 ${alerts.lowStock.length}`) : null)),
          h('div', null,
            h('div', { className: 'bfs-card' },
              h('div', { className: 'bfs-cardhead' }, h('h2', { className: 'bfs-cardtitle' }, '当前概览'), h('span', { className: 'bfs-pill' }, data.today)),
              h('div', { className: 'bfs-item' }, h('b', null, '💰 本月预算'), h('small', null, budgetText)),
              h('div', { className: 'bfs-item', style: { marginTop: 8 } }, h('b', null, `${modeInfo.icon} ${modeInfo.label}`), h('small', null, modeInfo.hint))),
            checkinCard,
            healthCard,
            workCard,
            h('div', { className: 'bfs-card' },
              h('div', { className: 'bfs-cardhead' }, h('h2', { className: 'bfs-cardtitle' }, '⏰ 自动化任务'), h('span', { className: 'bfs-pill' }, schedule?.available ? `${tasks.length} 个` : '暂不可读')),
              tasks.length ? h('div', { className: 'bfs-list' }, tasks.map((t) => h('div', { key: t.id, className: 'bfs-item' }, h('b', null, t.title), t.enabled === false ? h('span', { className: 'bfs-pill warn' }, '已暂停') : null, h('small', null, [t.status, t.nextRunAt ? `下次 ${t.nextRunAt}` : ''].filter(Boolean).join(' · '))))) : h('div', { className: 'bfs-empty' }, schedule?.available ? '还没有自动化任务。' : '宿主没有返回任务目录；本地提醒可在对话里查询。')),
            h('div', { className: 'bfs-card' },
              h('div', { className: 'bfs-cardhead' }, h('h2', { className: 'bfs-cardtitle' }, '⚙️ 周期、角色与偏好'), h('span', { className: 'bfs-sub' }, '仅保存在本机')),
              draft ? h('div', { className: 'bfs-form' },
                h('label', { className: 'bfs-label' }, '每月起始日', h('input', { className: 'bfs-input', type: 'number', min: 1, max: 31, value: draft.monthStartDay, onChange: (e) => setDraft({ ...draft, monthStartDay: e.target.value }) }), h('span', { className: 'bfs-hint' }, '例如填 26：本月 26 日到次月 25 日算一个周期。热力图与切换周期会立刻按此重排。')),
                h('label', { className: 'bfs-label' }, '角色口吻（可选，默认空）', h('textarea', { className: 'bfs-text', value: draft.rolePrompt, placeholder: '例如：说话简洁、像靠谱的管家。留空就是默认口吻。', onChange: (e) => setDraft({ ...draft, rolePrompt: e.target.value }) }), h('span', { className: 'bfs-hint' }, '只影响表达风格；不会篡改账目、库存或伪装真人。')),
                h('div', { className: 'bfs-two' },
                  h('label', { className: 'bfs-label' }, '日常生活偏好', h('textarea', { className: 'bfs-text', value: draft.daily, onChange: (e) => setDraft({ ...draft, daily: e.target.value }) })),
                  h('label', { className: 'bfs-label' }, '工作偏好', h('textarea', { className: 'bfs-text', value: draft.work, onChange: (e) => setDraft({ ...draft, work: e.target.value }) }))),
                h('label', { className: 'bfs-label' }, '兴趣爱好（独立存放，不参与管家判断）', h('textarea', { className: 'bfs-text', value: draft.interests, onChange: (e) => setDraft({ ...draft, interests: e.target.value }) })),
                stockEnabled ? h('div', { className: 'bfs-two' },
                  h('label', { className: 'bfs-label' }, '前日消耗打卡提醒', h('span', { className: 'bfs-row' }, h('input', { type: 'checkbox', checked: draft.checkinEnabled === true, onChange: (e) => setDraft({ ...draft, checkinEnabled: e.target.checked }) }), '开启提醒'), h('input', { className: 'bfs-input', style: { width: 110 }, type: 'time', value: draft.checkinTime, onChange: (e) => setDraft({ ...draft, checkinTime: e.target.value }) }), h('span', { className: 'bfs-hint' }, '默认 09:00'), h('span', { className: 'bfs-hint' }, 'DSH 未运行时不能后台提醒；下次启动后送达，仅确认前一天且不会自动扣库存。')),
                  h('label', { className: 'bfs-label' }, '健康膳食模式（默认关）', h('span', { className: 'bfs-row' }, h('input', { type: 'checkbox', checked: draft.healthMealMode === true, onChange: (e) => setDraft({ ...draft, healthMealMode: e.target.checked }) }), '开启后新排/调整餐单检查蔬菜、蛋白质、水果'), h('span', { className: 'bfs-hint' }, '不追溯改旧账，不拦零食，也不替代医生或营养师。'))) : null,
                h('div', { className: 'bfs-actions' }, h('span', { className: 'bfs-saving' }, saving ? '正在保存…' : '修改后记得保存'), h('button', { className: 'bfs-btn', disabled: saving, onClick: () => { setDraft(draftFrom(profile)); setError('') } }, '还原'), h('button', { className: 'bfs-btn primary', disabled: saving, onClick: saveForm }, '保存设置'))) : null))),
        h('div', { className: 'bfs-footer' }, '鲸鱼小管家 v0.4 本地预览｜数据来自本机小账本，不联网、不上传、不调用模型｜安装或更新后请完全重启 DSH 生效'), h('div', { className: 'bfs-footer' }, h('button', { className: 'bfs-btn', onClick: () => setReloadKey((n) => n + 1), disabled: loading }, loading ? '刷新中…' : '刷新本地数据'))))
    }
    return {
      name: 'bluefish-home-steward',
      inject: ['slots', 'layout'],
      apply(ctx) {
        const register = () => {
          const disposeIcon = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 55, label: () => '鲸鱼小管家' }, () => h(Logo)))
          const disposePage = ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, StewardPage))
          return () => { try { disposePage?.() } catch {} ; try { disposeIcon?.() } catch {} }
        }
        if (typeof ctx.effect === 'function') ctx.effect(register)
        else { const cleanup = register(); if (typeof ctx.on === 'function') ctx.on('dispose', cleanup) }
      },
    }
  },
})
