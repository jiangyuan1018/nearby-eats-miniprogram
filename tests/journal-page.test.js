const test = require('node:test')
const assert = require('node:assert/strict')
const journal = require('../miniprogram/lib/journal')
const pageFile = require.resolve('../miniprogram/pages/journal/index')
const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } })

function session(t) {
  const values = new Map()
  const toasts = []
  const modals = []
  let definition
  global.wx = {
    getStorageSync: key => structuredClone(values.get(key)),
    setStorageSync: (key, value) => values.set(key, structuredClone(value)),
    showToast: ({ title }) => toasts.push(title),
    showModal: options => modals.push(options)
  }
  global.Page = spec => { definition = spec }
  delete require.cache[pageFile]
  require(pageFile)
  t.after(() => { delete global.wx; delete global.Page; delete require.cache[pageFile] })
  return {
    toasts, modals,
    launch(options = {}, channel) {
      const page = {
        ...definition, data: structuredClone(definition.data), setData(changes) { Object.assign(this.data, changes) },
        getOpenerEventChannel: () => channel
      }
      page.onLoad(options)
      return page
    }
  }
}

test('手动记一顿、补记、跨年编辑和确认删除会立即更新年度回顾', t => {
  const { launch, toasts, modals } = session(t)
  const page = launch()
  assert.equal(page.data.summary.meals, 0)
  page.startNew()
  assert.equal(page.data.draft.date, journal.today())
  page.editField(event({ field: 'name' }, '川香小馆'))
  page.editField(event({ field: 'date' }, '2022-04-12'))
  page.editField(event({ field: 'note' }, '和同事吃水煮鱼'))
  page.save()
  assert.equal(page.data.year, 2022)
  assert.deepEqual(page.data.months[3], { month: 4, count: 1 })
  assert.equal(page.data.records[0].note, '和同事吃水煮鱼')
  assert.equal(page.data.firstMeal, '')
  const { id } = page.data.records[0]
  page.save()
  assert.equal(toasts.length, 1)
  page.editEntry(event({ id }))
  page.editField(event({ field: 'date' }, '2021-05-13'))
  page.save()
  assert.equal(page.data.year, 2021)
  assert.equal(page.data.months[4].count, 1)
  assert.equal(page.data.years.includes(2022), false)
  const current = launch()
  current.chooseYear(event({}, current.data.years.indexOf(2021)))
  assert.equal(current.data.records[0].id, id)
  current.removeEntry(event({ id }))
  modals.at(-1).success({ cancel: true })
  assert.equal(current.data.summary.meals, 1)
  current.removeEntry(event({ id }))
  modals.at(-1).success({ confirm: true })
  assert.deepEqual(journal.read(), [])
  assert.equal(current.data.summary.meals, 0)
  assert.equal(current.data.year, Number(journal.today().slice(0, 4)))
})

test('从真实卡主动预填特殊字符店名，取消和仅打开均不会写入，迟到事件不覆盖手填内容', t => {
  const { launch } = session(t)
  const special = '鱼&米 + 100%·%2F#1'
  let receive
  const channel = {
    on(name, callback) { assert.equal(name, 'mealPlace'); receive = callback; receive({ name: special }) },
    off(name, callback) { assert.equal(name, 'mealPlace'); assert.equal(callback, receive) }
  }
  const page = launch({ compose: '1' }, channel)
  assert.equal(page.data.draft.name, special)
  page.editField(event({ field: 'name' }, ''))
  receive({ name: special })
  assert.equal(page.data.draft.name, '')
  page.closeForm()
  assert.deepEqual(journal.read(), [])
  page.startNew()
  receive({ name: special })
  assert.equal(page.data.draft.name, '')
  page.onUnload()
  const viaCard = launch({ compose: '1' }, channel)
  viaCard.save()
  assert.equal(journal.read()[0].name, special)
  assert.equal(launch({ compose: '1' }).data.draft.name, '')
  assert.equal(launch({ name: special }).data.form, '')
})

test('首次仅传最近12条，年度数字、并列常去和最早记录覆盖全年', t => {
  const { launch } = session(t)
  for (let day = 1; day <= 26; day++) {
    const name = day % 2 ? '面馆' : '饺子馆'
    journal.add(journal.newId(), { name, date: '2020-09-' + String(day).padStart(2, '0'), note: '' })
  }
  const page = launch()
  page.chooseYear(event({}, page.data.years.indexOf(2020)))
  assert.equal(page.data.summary.meals, 26)
  assert.equal(page.data.summary.shops, 2)
  assert.deepEqual(new Set(page.data.summary.regulars), new Set(['面馆', '饺子馆']))
  assert.equal(page.data.summary.topVisits, 13)
  assert.equal(page.data.months[8].count, 26)
  assert.equal(page.data.firstMeal, '9 月 1 日 · 面馆')
  assert.equal(page.data.summary.entries, undefined)
  assert.equal(page.data.records.length, 12)
  assert.equal(page.data.records[0].date, '2020-09-26')
  page.moreRecords()
  assert.equal(page.data.records.length, 24)
  page.moreRecords()
  assert.equal(page.data.records.length, 26)
  assert.equal(page.data.hasMore, false)
})

test('读取、保存、删除失败可重试，保留草稿，不误报成功', t => {
  const { launch, toasts, modals } = session(t)
  const reader = t.mock.method(wx, 'getStorageSync', () => { throw Error('read') })
  const page = launch({ compose: '1' })
  assert.ok(page.data.readError)
  reader.mock.restore()
  page.reload()
  assert.equal(page.data.form, 'add')
  page.save()
  assert.ok(page.data.formError)
  page.editField(event({ field: 'name' }, '香满楼'))
  const writer = t.mock.method(wx, 'setStorageSync', () => { throw Error('full') })
  page.save()
  assert.ok(page.data.formError)
  assert.equal(page.data.draft.name, '香满楼')
  assert.equal(toasts.length, 0)
  writer.mock.restore()
  page.save()
  const { id } = page.data.records[0]
  const full = t.mock.method(wx, 'setStorageSync', () => { throw Error('full') })
  page.removeEntry(event({ id }))
  modals.at(-1).success({ confirm: true })
  assert.ok(page.data.deleteError)
  assert.equal(page.data.records[0].id, id)
  assert.equal(toasts.length, 1)
  full.mock.restore()
  page.removeEntry(event({ id }))
  modals.at(-1).success({ confirm: true })
  assert.equal(page.data.records.length, 0)
  assert.equal(toasts.length, 2)
})
