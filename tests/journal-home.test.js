const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const journal = require('../miniprogram/lib/journal')
const pagePath = require.resolve('../miniprogram/pages/home/index')
const modeEvent = mode => ({ currentTarget: { dataset: { mode } } })

function launch(t) {
  const store = new Map()
  const called = { gps: 0, search: 0, maps: 0, journal: [] }
  const specials = '清汤 %2F + & # 面馆'
  const restaurants = ['甲店', specials, '乙店'].map((name, i) => ({
    id: String(i), name, address: name + '的地址', category: '面馆',
    latitude: 31 + i / 1000, longitude: 121.5, distance: 180 + i
  }))
  let definition
  global.Page = value => { definition = value }
  global.wx = {
    getStorageSync: key => store.get(key) || '',
    setStorageSync: (key, value) => store.set(key, structuredClone(value)),
    getLocation(options) { called.gps++; options.success({ latitude: 31, longitude: 121.5 }) },
    request(options) { called.search++; options.success({ statusCode: 200, data: { restaurants } }) },
    openLocation(options) { called.maps++; options.success() },
    navigateTo(options) {
      const eventChannel = { emit: (event, value) => called.journal.push({ url: options.url, event, value }) }
      options.success({ eventChannel })
    }
  }
  delete require.cache[pagePath]
  require(pagePath)
  t.after(() => { delete global.wx; delete global.Page; delete require.cache[pagePath] })
  const page = { ...definition, data: structuredClone(definition.data), setData(d) { Object.assign(this.data, d) } }
  page.onLoad()
  return { page, called, specials }
}

test('演示抽店和查看地图不会向个人饭记写入示例，首页有独立手记和年度入口', async t => {
  const { page, called } = launch(t)
  const wxml = fs.readFileSync(pagePath.replace(/\.js$/, '.wxml'), 'utf8')
  assert.match(wxml, /url="\/pages\/journal\/index\?compose=1"/)
  assert.match(wxml, /url="\/pages\/journal\/index"/)
  await page.draw()
  page.recordCurrentMeal()
  page.openMap()
  assert.equal(page.data.stage, 'demoMap')
  assert.deepEqual(journal.read(), [])
  assert.deepEqual(called, { gps: 0, search: 0, maps: 0, journal: [] })
})

test('选真实店只看地图，显式记一顿能原样带入店名；同位置同随机数时饭记不改变顺序', async t => {
  const { page, called, specials } = launch(t)
  t.mock.method(Math, 'random', () => 0)
  page.switchMode(modeEvent('real'))
  await page.draw()
  assert.equal(page.data.current.name, specials)
  page.openMap()
  page.recordCurrentMeal()
  assert.deepEqual(called.journal, [{ url: '/pages/journal/index?compose=1', event: 'mealPlace', value: { name: specials } }])
  assert.deepEqual(journal.read(), [])
  const collect = () => {
    const ids = []
    while (page.data.stage === 'card') { ids.push(page.data.current.id); page.next() }
    return ids
  }
  const before = collect()
  journal.add(journal.newId(), { name: specials, date: journal.today(), note: '' })
  await page.anotherRound()
  assert.deepEqual(collect(), before)
  assert.equal(called.gps, 1)
  assert.equal(called.maps, 1)
  assert.equal(called.search, 2)
})
