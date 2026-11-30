const test = require('node:test')
const assert = require('node:assert/strict')
const path = require.resolve('../miniprogram/pages/home/index')
const choose = dataset => ({ currentTarget: { dataset } })
const landmarks = [
  { id: 'west', name: '中央公园', address: '公园西门', latitude: 31.2, longitude: 121.4 },
  { id: 'east', name: '中央公园', address: '公园东门', latitude: 31.3, longitude: 121.5 }
]
const meal = { id: 'meal', name: '餐馆', category: '中餐厅', address: '测试路5号', distance: 55, latitude: 31.3, longitude: 121.5 }

function session(t) {
  const store = new Map()
  const calls = { locations: 0, searches: 0, nearby: [] }
  let pageConfig
  global.Page = page => { pageConfig = page }
  delete require.cache[path]
  require(path)
  global.wx = {
    getStorageSync: key => store.get(key),
    setStorageSync: (key, value) => store.set(key, structuredClone(value)),
    removeStorageSync: key => store.delete(key),
    getLocation(options) {
      calls.locations++
      options.success({ latitude: 22.5, longitude: 114 })
    },
    request(options) {
      if (options.url.endsWith('/api/landmarks')) {
        calls.searches++
        options.success({ statusCode: 200, data: { landmarks } })
      } else {
        calls.nearby.push(options.data)
        options.success({ statusCode: 200, data: { restaurants: [meal] } })
      }
    }
  }
  t.after(() => { delete global.Page; delete global.wx; delete require.cache[path] })
  function launch() {
    const page = { ...pageConfig, data: structuredClone(pageConfig.data), setData(delta) { Object.assign(this.data, delta) } }
    page.onLoad()
    return page
  }
  return { launch, calls, store }
}

async function select(page, id) {
  page.openLandmarks()
  page.inputCity({ detail: { value: '上海' } })
  page.inputKeyword({ detail: { value: '中央公园' } })
  await page.searchLandmarks()
  await page.chooseLandmark(choose({ id }))
}

test('首次演示，切换的模式在下次启动时恢复，不自动定位或联网', t => {
  const { launch, calls } = session(t)
  const first = launch()
  assert.equal(first.data.mode, 'demo')
  first.switchMode(choose({ mode: 'real' }))
  const second = launch()
  assert.equal(second.data.mode, 'real')
  second.switchMode(choose({ mode: 'demo' }))
  assert.equal(launch().data.mode, 'demo')
  assert.deepEqual(calls, { locations: 0, searches: 0, nearby: [] })
})

test('主动收藏同名地标、回访直接按坐标抽店，可替换及清除', async t => {
  const { launch, calls } = session(t)
  const first = launch()
  first.switchMode(choose({ mode: 'real' }))
  await select(first, 'east')
  assert.equal(launch().data.savedLandmark, null, '选中地标不会自动保存')
  first.saveLandmark()
  const next = launch()
  assert.equal(next.data.savedLandmark.address, '公园东门')
  assert.equal(next.data.savedLandmark.city, '上海')
  await Promise.all([next.drawAtSavedLandmark(), next.drawAtSavedLandmark()])
  assert.equal(next.data.stage, 'card')
  assert.equal(calls.searches, 1)
  assert.equal(calls.locations, 0)
  assert.deepEqual(calls.nearby, Array(2).fill({ latitude: 31.3, longitude: 121.5 }))
  await select(next, 'west')
  assert.equal(next.data.savedLandmark.id, 'east')
  next.saveLandmark()
  assert.equal(launch().data.savedLandmark.address, '公园西门')
  next.clearSavedLandmark()
  const cleared = launch()
  assert.equal(cleared.data.savedLandmark, null)
  const requests = calls.nearby.length
  await cleared.drawAtSavedLandmark()
  assert.equal(calls.nearby.length, requests)
})

test('演示地标和 GPS 坐标都不能写入常用地标；主按钮仍主动定位', async t => {
  const { launch, store, calls } = session(t)
  const page = launch()
  await page.draw()
  page.saveLandmark()
  assert.equal(store.size, 0)
  page.switchMode(choose({ mode: 'real' }))
  await select(page, 'west')
  page.saveLandmark()
  const savedBefore = structuredClone([...store])
  const revisit = launch()
  await revisit.draw()
  revisit.saveLandmark()
  assert.deepEqual([...store], savedBefore)
  assert.equal(calls.locations, 1)
  assert.deepEqual(calls.nearby.at(-1), { latitude: 22.5, longitude: 114 })
})

test('偏好读取失败可继续体验；写入失败不伪报保存、替换或清除成功', async t => {
  const { launch } = session(t)
  const page = launch()
  page.switchMode(choose({ mode: 'real' }))
  await select(page, 'east')
  page.saveLandmark()
  const old = page.data.savedLandmark
  await select(page, 'west')
  global.wx.setStorageSync = global.wx.removeStorageSync = () => { throw Error('storage unavailable') }
  page.saveLandmark()
  assert.deepEqual(page.data.savedLandmark, old)
  assert.match(page.data.preferenceNotice, /保存失败/)
  page.clearSavedLandmark()
  assert.deepEqual(page.data.savedLandmark, old)
  assert.match(page.data.preferenceNotice, /清除失败/)
  page.switchMode(choose({ mode: 'demo' }))
  assert.equal(page.data.mode, 'demo')
  assert.match(page.data.preferenceNotice, /未能记住/)
  global.wx.getStorageSync = () => { throw Error('read failed') }
  const recovery = launch()
  assert.equal(recovery.data.mode, 'demo')
  assert.equal(recovery.data.savedLandmark, null)
  assert.match(recovery.data.preferenceNotice, /读取/)
  await recovery.draw()
  assert.equal(recovery.data.stage, 'card')
})

test('损坏或陈旧的偏好不产生网络请求，也不会将样本或无效坐标当作常用地标', async t => {
  const { launch, store, calls } = session(t)
  const first = launch()
  first.switchMode(choose({ mode: 'real' }))
  await select(first, 'east')
  first.saveLandmark()
  const record = first.data.savedLandmark
  const [favoriteKey] = [...store].find(([, value]) => typeof value === 'object')
  const [modeKey] = [...store].find(([, value]) => value === 'real')
  for (const raw of [[], 3, 'broken', { ...record, kind: 'demo' }, { ...record, id: 'demo-metro' },
    { ...record, latitude: null }, { ...record, longitude: 181 }, { ...record, name: ' ' }]) {
    store.set(favoriteKey, raw)
    const reopened = launch()
    assert.equal(reopened.data.savedLandmark, null)
    await reopened.drawAtSavedLandmark()
  }
  store.set(modeKey, 123)
  assert.equal(launch().data.mode, 'demo')
  assert.equal(calls.searches, 1)
  assert.equal(calls.nearby.length, 1)
  assert.equal(calls.locations, 0)
})

test('从餐馆卡的地标页直接回到收藏的同名地点；连点只查一次，清除后无法再用', async t => {
  const { launch, calls } = session(t)
  const page = launch()
  page.switchMode(choose({ mode: 'real' }))
  await select(page, 'east')
  page.saveLandmark()
  await select(page, 'west')
  assert.equal(page.data.sourceLandmark.address, '公园西门')
  page.openLandmarks()
  const before = structuredClone(calls)
  assert.equal(page.data.savedLandmark.address, '公园东门')
  await Promise.all([page.drawAtSavedLandmark(), page.drawAtSavedLandmark()])
  assert.equal(page.data.stage, 'card')
  assert.equal(page.data.sourceLandmark.address, '公园东门')
  assert.equal(calls.searches, before.searches)
  assert.equal(calls.locations, before.locations)
  assert.deepEqual(calls.nearby.slice(before.nearby.length), [{ latitude: 31.3, longitude: 121.5 }])
  page.clearSavedLandmark()
  page.openLandmarks()
  await page.drawAtSavedLandmark()
  assert.equal(page.data.stage, 'landmarks')
  assert.equal(page.data.savedLandmark, null)
  assert.equal(calls.nearby.length, before.nearby.length + 1)
})

test('从卡片切到常用地标失败，可以无请求回到原店与原搜索中心', async t => {
  const { launch } = session(t)
  const page = launch()
  page.switchMode(choose({ mode: 'real' }))
  await select(page, 'east')
  page.saveLandmark()
  await select(page, 'west')
  const original = page.data.current
  const fail = t.mock.method(global.wx, 'request', options => {
    assert.ok(options.url.endsWith('/api/nearby'))
    assert.deepEqual(options.data, { latitude: 31.3, longitude: 121.5 })
    options.fail({ errMsg: 'request:fail timeout' })
  })
  page.openLandmarks()
  await page.drawAtSavedLandmark()
  assert.equal(page.data.stage, 'error')
  assert.equal(page.data.canResumeRound, true)
  page.resumeRound()
  assert.equal(page.data.stage, 'card')
  assert.deepEqual(page.data.current, original)
  assert.equal(page.data.sourceLandmark.id, 'west')
  assert.equal(fail.mock.callCount(), 1)
})

test('同名候选仅保存在当前 Page，切模式和冷启动不带出搜索结果', async t => {
  const { launch, store, calls } = session(t)
  const page = launch()
  page.switchMode(choose({ mode: 'real' }))
  await select(page, 'east')
  page.openLandmarks()
  assert.deepEqual(page.data.candidates, landmarks)
  assert.deepEqual([...store.values()], ['real'])
  const fresh = launch()
  fresh.openLandmarks()
  assert.deepEqual(fresh.data.candidates, [])
  page.switchMode(choose({ mode: 'demo' }))
  page.switchMode(choose({ mode: 'real' }))
  page.openLandmarks()
  assert.deepEqual(page.data.candidates, [])
  assert.equal(calls.searches, 1)
})
