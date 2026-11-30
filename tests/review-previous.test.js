const test = require('node:test')
const assert = require('node:assert/strict')

const pagePath = require.resolve('../miniprogram/pages/home/index')
const demo = require('../miniprogram/lib/demo')
const restaurants = ['A', 'B', 'C'].map((id, i) => ({
  id, name: id + '餐馆', address: id + '路 5 号', category: '中餐厅',
  latitude: 31 + i / 1000, longitude: 121, distance: 100 * i
}))

function launch(t, mode, nearbyPlaces = restaurants) {
  const calls = { nearby: 0, locations: 0, storageWrites: 0, map: [] }
  global.wx = {
    getStorageSync() { return '' },
    setStorageSync() { calls.storageWrites++ },
    getLocation(options) { calls.locations++; options.success({ latitude: 31, longitude: 121 }) },
    request(options) {
      assert.ok(options.url.endsWith('/api/nearby'))
      calls.nearby++
      options.success({ statusCode: 200, data: { restaurants: nearbyPlaces } })
    },
    openLocation(options) { calls.map.push(options) }
  }
  let definition
  global.Page = value => { definition = value }
  delete require.cache[pagePath]
  require(pagePath)
  t.after(() => { delete global.Page; delete global.wx; delete require.cache[pagePath] })
  const page = { ...definition, data: structuredClone(definition.data), setData(value) { Object.assign(this.data, value) } }
  page.onLoad()
  if (mode === 'real') page.switchMode({ currentTarget: { dataset: { mode } } })
  return { page, calls }
}

for (const mode of ['demo', 'real']) {
  for (const size of [1, 3]) {
    test(mode + ' 模式结束 ' + size + ' 家的一轮后，反复回看末张与打开地图不增加抽店请求', async t => {
      let demoDraw
      if (mode === 'demo') {
        const samples = demo.findRestaurants(demo.defaultCenter).slice(0, size)
        demoDraw = t.mock.method(demo, 'findRestaurants', () => samples)
      }
      const { page, calls } = launch(t, mode, restaurants.slice(0, size))
      await page.draw()
      assert.equal(page.data.total, size)
      for (let index = 1; index < size; index++) page.next()
      const last = page.data.current
      page.next()
      for (let visit = 0; visit < 2; visit++) {
        assert.equal(page.data.stage, 'end')
        page.backToCurrent()
        assert.equal(page.data.stage, 'card')
        assert.equal(page.data.cardIndex, size)
        assert.deepEqual(page.data.current, last)
        page.openMap()
        if (mode === 'demo') {
          assert.equal(page.data.stage, 'demoMap')
          page.openWeChatMap()
        }
        const map = calls.map[visit]
        assert.equal(map.longitude, last.longitude)
        assert.equal(map.latitude, last.latitude)
        assert.ok(map.name.includes(last.name))
        if (visit === 0) {
          map.fail({ errMsg: 'openLocation:fail unavailable' })
          assert.ok(page.data.mapError)
        } else {
          map.success()
        }
        if (mode === 'demo') page.backToCard()
        page.next()
      }
      assert.equal(page.data.stage, 'end')
      assert.equal(calls.nearby, mode === 'real' ? 1 : 0)
      assert.equal(calls.locations, mode === 'real' ? 1 : 0)
      assert.equal(calls.storageWrites, mode === 'real' ? 1 : 0)
      if (demoDraw) assert.equal(demoDraw.mock.callCount(), 1)
    })
  }

  test(mode + ' 模式只回看上一家；地图失败、重试和返回后保持抽店顺序', async t => {
    const { page, calls } = launch(t, mode)
    await page.draw()
    const first = page.data.current
    page.reviewPrevious()
    assert.equal(page.data.reviewingPrevious, false)
    page.next()
    const second = page.data.current
    page.reviewPrevious()
    assert.equal(page.data.current.id, first.id)
    assert.equal(page.data.cardIndex, 2)
    assert.equal(page.data.reviewingPrevious, true)
    page.next()
    page.reviewPrevious()
    assert.equal(page.data.current.id, first.id)
    page.openMap()
    if (mode === 'demo') {
      assert.equal(page.data.stage, 'demoMap')
      page.openWeChatMap()
    }
    assert.equal(calls.map[0].latitude, first.latitude)
    assert.ok(calls.map[0].name.includes(first.name))
    assert.equal(calls.map[0].address, first.address)
    calls.map[0].fail({ errMsg: 'openLocation:fail unavailable' })
    assert.ok(page.data.mapError)
    page.openWeChatMap()
    assert.equal(calls.map[1].longitude, first.longitude)
    if (mode === 'demo') page.backToCard()
    assert.equal(page.data.reviewingPrevious, true)
    page.backToCurrent()
    calls.map[1].fail({ errMsg: 'openLocation:fail late' })
    assert.equal(page.data.current.id, second.id)
    assert.equal(page.data.cardIndex, 2)
    assert.equal(page.data.mapError, '')
    const ids = [first.id, second.id]
    while (page.data.stage === 'card') {
      page.next()
      if (page.data.stage === 'card') ids.push(page.data.current.id)
    }
    assert.equal(new Set(ids).size, page.data.total)
    assert.equal(calls.locations, mode === 'demo' ? 0 : 1)
    assert.equal(calls.nearby, mode === 'demo' ? 0 : 1)
    assert.equal(calls.storageWrites, mode === 'demo' ? 0 : 1)
    await page.anotherRound()
    assert.equal(page.data.cardIndex, 1)
    assert.equal(page.data.reviewingPrevious, false)
  })
}

function finishRound(page) {
  while (page.data.cardIndex < page.data.total) page.next()
  const last = page.data.current
  page.next()
  assert.equal(page.data.stage, 'end')
  return last
}

for (const outcome of ['loading', 'empty', 'error']) {
  test('再来一轮处于 ' + outcome + ' 时可回到末家，恢复不发请求，迟到结果不覆盖原卡', async t => {
    const { page, calls } = launch(t, 'real')
    await page.draw()
    const last = finishRound(page)
    let request
    const handler = t.mock.method(global.wx, 'request', opts => { request = opts })
    const pending = page.anotherRound()
    assert.equal(page.data.stage, 'loading')
    if (outcome === 'empty') request.success({ statusCode: 200, data: { restaurants: [] } })
    if (outcome === 'error') request.fail({ errMsg: 'request:fail timeout' })
    if (outcome !== 'loading') await pending
    assert.equal(page.data.stage, outcome)
    assert.equal(page.data.canResumeRound, true)
    assert.equal(page.data.current, null)
    page.resumeRound()
    if (outcome === 'loading') {
      request.success({ statusCode: 200, data: { restaurants: [{ ...last, id: 'late' }] } })
      await pending
    }
    assert.deepEqual(page.data.current, last)
    assert.equal(page.data.stage, 'card')
    assert.equal(page.data.sourceLabel, '当前位置')
    assert.equal(page.data.cardIndex, page.data.total)
    assert.equal(handler.mock.callCount(), 1)
    assert.equal(calls.locations, 1)
  })
}

test('改搜其他地标失败能恢复原末家；主动重试沿用新地标，成功后只恢复新一轮', async t => {
  const { page } = launch(t, 'real')
  await page.draw()
  const oldLast = finishRound(page)
  const target = { id: 'east', name: '中央公园', address: '北门', latitude: 30.5, longitude: 120.2 }
  const newMeal = { ...restaurants[0], id: 'new', name: '新位置餐厅' }
  const nearby = []
  t.mock.method(global.wx, 'request', options => {
    if (options.url.endsWith('/api/landmarks')) {
      options.success({ statusCode: 200, data: { landmarks: [target] } })
    } else {
      nearby.push(options)
      if (nearby.length === 3) options.success({ statusCode: 200, data: { restaurants: [newMeal] } })
      else options.fail({ errMsg: 'request:fail timeout' })
    }
  })
  async function changeArea() {
    page.openLandmarks()
    page.inputCity({ detail: { value: '上海' } })
    page.inputKeyword({ detail: { value: target.name } })
    await page.searchLandmarks()
    await page.chooseLandmark({ currentTarget: { dataset: { id: target.id } } })
  }
  await changeArea()
  assert.equal(page.data.sourceLabel, target.name)
  page.resumeRound()
  assert.deepEqual(page.data.current, oldLast)
  assert.equal(page.data.sourceLabel, '当前位置')
  assert.equal(page.data.sourceLandmark, null)
  assert.equal(nearby.length, 1)
  page.next()
  await changeArea()
  assert.equal(page.data.stage, 'error')
  await page.retry()
  assert.equal(page.data.stage, 'card')
  assert.equal(page.data.current.id, newMeal.id)
  assert.equal(page.data.total, 1)
  finishRound(page)
  await page.anotherRound()
  page.resumeRound()
  assert.equal(page.data.current.id, newMeal.id)
  assert.equal(page.data.sourceLabel, target.name)
  assert.equal(page.data.sourceLandmark.id, target.id)
  assert.deepEqual(nearby.map(call => call.data), Array(4).fill({ latitude: target.latitude, longitude: target.longitude }))
})
