const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const pagePath = require.resolve('../miniprogram/pages/home/index.js')
const templatePath = path.join(path.dirname(pagePath), 'index.wxml')
const position = { latitude: 31.22, longitude: 121.48 }
const landmarks = [
  { id: 'exit-east', name: '中心广场', address: '上海市浦东新区测试路东口', latitude: 31.23, longitude: 121.53 },
  { id: 'exit-west', name: '中心广场', address: '上海市徐汇区测试路西口', latitude: 31.19, longitude: 121.40 }
]
const restaurants = ['甲', '乙', '丙'].map((label, i) => ({
  id: 'meal-' + i, name: label + '餐馆', address: '测试路' + (i + 1) + '号',
  category: '中餐厅', distance: 150 + i * 100,
  latitude: position.latitude + (i + 1) * 0.001, longitude: position.longitude
}))

function field(value) { return { detail: { value } } }
function item(dataset) { return { currentTarget: { dataset } } }
function response(data) { return { statusCode: 200, data } }

function openPage(t, settings = {}) {
  let definition
  const calls = { locations: [], requests: [], maps: [] }
  global.Page = value => { definition = value }
  global.wx = {
    getLocation(options) {
      calls.locations.push(options)
      queueMicrotask(() => settings.locate ? settings.locate(options) : options.success(position))
    },
    request(options) {
      calls.requests.push(options)
      queueMicrotask(() => {
        if (settings.request) return settings.request(options)
        options.success(response(options.url.includes('/api/landmarks') ? { landmarks } : { restaurants }))
      })
      return { abort() {} }
    },
    openLocation(options) {
      calls.maps.push(options)
      queueMicrotask(() => settings.map ? settings.map(options) : options.success?.({}))
    }
  }
  delete require.cache[pagePath]
  require(pagePath)
  t.after(() => {
    delete global.wx
    delete global.Page
    delete require.cache[pagePath]
  })
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(changes, done) { Object.assign(this.data, changes); done?.() }
  }
  page.onLoad()
  return { page, calls }
}

function checkMap(card, options) {
  assert.equal(options.latitude, card.latitude)
  assert.equal(options.longitude, card.longitude)
  assert.ok(options.name.includes(card.name))
  assert.ok(options.address.includes(card.address))
}

function collectRound(page) {
  const ids = []
  const { total } = page.data
  assert.ok(Number.isInteger(total) && total > 0)
  for (let i = 0; i < total; i++) {
    assert.equal(page.data.stage, 'card')
    ids.push(page.data.current.id)
    page.next()
  }
  assert.equal(new Set(ids).size, total)
  return ids
}

const switchToReal = page => page.switchMode(item({ mode: 'real' }))
const browseLandmarks = async page => {
  page.openLandmarks()
  page.inputCity(field('上海'))
  page.inputKeyword(field('中心广场'))
  await page.searchLandmarks()
}

test('首次打开演示模式，抽完整轮、查看门店、再来一轮全程不用定位或请求后端', async t => {
  const { page, calls } = openPage(t)
  assert.equal(page.data.stage, 'home')
  assert.equal(page.data.mode, 'demo')
  await page.draw()
  assert.equal(page.data.stage, 'card')
  assert.ok(page.data.total >= 2)
  const first = page.data.current
  await page.openMap()
  assert.equal(page.data.stage, 'demoMap')
  assert.equal(page.data.current.id, first.id)
  assert.equal(calls.maps.length, 0)
  page.backToCard()
  assert.equal(page.data.stage, 'card')
  assert.equal(page.data.current.id, first.id)
  collectRound(page)
  assert.equal(page.data.stage, 'end')
  await page.anotherRound()
  assert.equal(page.data.stage, 'card')
  assert.equal(calls.requests.length, 0)
  assert.equal(calls.locations.length, 0)
})

test('选定示例地标后，离线位置图方向和直线距离与两点坐标吻合，可主动打开微信地图', async t => {
  const { page, calls } = openPage(t)
  page.openLandmarks()
  page.inputCity(field('上海市'))
  page.inputKeyword(field('人民广场'))
  await page.searchLandmarks()
  const center = page.data.candidates.find(point => point.id === 'demo-plaza')
  assert.ok(center)
  await page.chooseLandmark(item({ id: center.id }))
  const count = page.data.total
  assert.ok(count >= 2)
  for (let index = 0; index < count; index++) {
    const card = page.data.current
    await page.openMap()
    assert.equal(page.data.stage, 'demoMap')
    const { centerX, centerY, placeX, placeY } = page.data.plot
    for (const pct of [centerX, centerY, placeX, placeY]) {
      assert.ok(Number.isFinite(pct) && pct >= 0 && pct <= 100)
    }
    // 将不足 800 米的经纬度差换算为当地东西、南北距离，独立复核卡片的距离和落点方向。
    const east = (card.longitude - center.longitude) * 111195 * Math.cos(center.latitude * Math.PI / 180)
    const north = (card.latitude - center.latitude) * 111195
    assert.ok(Math.abs(Math.hypot(east, north) - card.distance) < 1)
    if (Math.abs(east) > 4) assert.equal(Math.sign(placeX - centerX), Math.sign(east))
    if (Math.abs(north) > 4) assert.equal(Math.sign(centerY - placeY), Math.sign(north))
    if (index === count - 1) {
      assert.equal(calls.maps.length, 0)
      await page.openWeChatMap()
      assert.equal(calls.maps.length, 1)
      checkMap(card, calls.maps[0])
    }
    page.backToCard()
    assert.equal(page.data.stage, 'card')
    assert.equal(page.data.cardIndex, index + 1)
    assert.equal(page.data.current.id, card.id)
    page.next()
  }
  assert.equal(page.data.stage, 'end')
  assert.equal(calls.requests.length, 0)
  assert.equal(calls.locations.length, 0)
})

test('真实模式只在点击后定位，整轮换店共一次餐馆请求，地图打开当前卡片', async t => {
  const { page, calls } = openPage(t)
  switchToReal(page)
  assert.equal(calls.locations.length, 0)
  assert.equal(calls.requests.length, 0)
  await Promise.all([page.draw(), page.draw()])
  assert.equal(calls.locations.length, 1)
  assert.equal(calls.locations[0].type, 'gcj02')
  assert.equal(calls.requests.length, 1)
  assert.ok(calls.requests[0].url.endsWith('/api/nearby'))
  assert.deepEqual(calls.requests[0].data, position)
  const { current } = page.data
  await page.openMap()
  checkMap(current, calls.maps[0])
  assert.deepEqual(new Set(collectRound(page)), new Set(restaurants.map(r => r.id)))
  assert.equal(page.data.stage, 'end')
  assert.equal(calls.requests.length, 1)
  await page.anotherRound()
  assert.equal(calls.requests.length, 2)
})

for (const failure of ['getLocation:fail auth deny', 'getLocation:fail api scope is not declared']) {
  test('定位失败可用同名地标继续抽店（' + failure + '）', async t => {
    const { page, calls } = openPage(t, { locate: options => options.fail({ errMsg: failure }) })
    switchToReal(page)
    await page.draw()
    assert.notEqual(page.data.stage, 'card')
    assert.equal(calls.requests.length, 0)
    await browseLandmarks(page)
    assert.equal(page.data.stage, 'landmarks')
    assert.deepEqual(page.data.candidates.map(c => [c.id, c.address]), landmarks.map(c => [c.id, c.address]))
    assert.ok(calls.requests[0].url.endsWith('/api/landmarks'))
    assert.deepEqual(calls.requests[0].data, { city: '上海', keyword: '中心广场' })
    const selected = landmarks[1]
    await page.chooseLandmark(item({ id: selected.id }))
    assert.equal(page.data.stage, 'card')
    assert.equal(calls.requests.length, 2)
    assert.deepEqual(calls.requests[1].data, { latitude: selected.latitude, longitude: selected.longitude })
    assert.equal(calls.locations.length, 1)
  })
}

test('附近没有正餐时可改地标，手输入口不会请求设备位置', async t => {
  const { page, calls } = openPage(t, {
    request(options) {
      options.success(response(options.url.includes('/api/landmarks') ? { landmarks } : { restaurants: [] }))
    }
  })
  switchToReal(page)
  await browseLandmarks(page)
  await page.chooseLandmark(item({ id: landmarks[0].id }))
  assert.equal(page.data.stage, 'empty')
  page.openLandmarks()
  assert.equal(page.data.stage, 'landmarks')
  assert.equal(calls.locations.length, 0)
})

test('餐馆字段损坏时可重试，混合批次仅展示能打开地图的完整餐馆', async t => {
  const valid = [{ ...restaurants[0], distance: 0 }, { ...restaurants[1], distance: 800 }]
  const broken = [
    { id: 'missing' }, ...[
      { id: ' ' }, { name: '' }, { address: ' ' }, { category: null },
      { latitude: 91 }, { longitude: '121.48' }, { distance: '10' }, { distance: -1 }, { distance: 801 }
    ].map((bad, i) => ({ ...restaurants[2], id: 'bad-' + i, ...bad }))
  ]
  let rows = broken
  const { page, calls } = openPage(t, { request: options => options.success(response({ restaurants: rows })) })
  switchToReal(page)
  await page.draw()
  assert.equal(page.data.stage, 'error')
  assert.match(page.data.errorMessage, /数据格式.*重试/)
  page.openMap()
  assert.equal(calls.maps.length, 0)
  rows = [...broken, ...valid]
  await page.retry()
  assert.equal(page.data.total, valid.length)
  const viewed = []
  for (let i = 0; i < valid.length; i++) {
    const card = page.data.current
    viewed.push(card.id)
    await page.openMap()
    checkMap(valid.find(place => place.id === card.id), calls.maps.at(-1))
    page.next()
  }
  assert.deepEqual(viewed.sort(), valid.map(place => place.id).sort())
  assert.equal(calls.requests.length, 2)
  assert.equal(calls.locations.length, 1)
  rows = []
  await page.anotherRound()
  assert.equal(page.data.stage, 'empty')
})

test('地标字段损坏可重试，真正无结果和有坐标无地址的候选均可正常处理', async t => {
  const broken = [{ id: 'missing', name: '没有坐标' }, { ...landmarks[0], name: ' ' }, null]
  const { address, ...withoutAddress } = landmarks[1]
  let rows = broken
  const { page, calls } = openPage(t, { request(options) {
    options.success(response(options.url.endsWith('/api/landmarks') ? { landmarks: rows } : { restaurants }))
  } })
  switchToReal(page)
  await browseLandmarks(page)
  assert.deepEqual(page.data.candidates, [])
  assert.equal(page.data.landmarkRequestFailed, true)
  assert.match(page.data.landmarkMessage, /数据格式.*重试/)
  rows = []
  await page.searchLandmarks()
  assert.equal(page.data.landmarkRequestFailed, false)
  assert.match(page.data.landmarkMessage, /没找到/)
  rows = [...broken, withoutAddress]
  await page.searchLandmarks()
  assert.deepEqual(page.data.candidates, [{ ...withoutAddress, address: '' }])
  await page.chooseLandmark(item({ id: withoutAddress.id }))
  assert.equal(page.data.stage, 'card')
  assert.deepEqual(calls.requests.at(-1).data, { latitude: withoutAddress.latitude, longitude: withoutAddress.longitude })
  assert.equal(calls.locations.length, 0)
  assert.equal(calls.requests.length, 4)
})

test('断网或服务端拒绝后均能重试，真实模式保持同一中心并只显示后端门店', async t => {
  let attempts = 0
  const { page, calls } = openPage(t, {
    request(options) {
      attempts++
      if (attempts === 1) return options.fail({ errMsg: 'request:fail connection refused' })
      if (attempts === 2) return options.success({ statusCode: 503, data: { error: { code: 'NO_KEY', message: '尚未配置地图 Key' } } })
      options.success(response({ restaurants }))
    }
  })
  switchToReal(page)
  await page.draw()
  assert.equal(page.data.stage, 'error')
  await page.retry()
  assert.equal(page.data.stage, 'error')
  assert.match(JSON.stringify(page.data), /尚未配置地图 Key/)
  await page.retry()
  assert.equal(page.data.stage, 'card')
  assert.equal(attempts, 3)
  assert.equal(calls.locations.length, 1)
  assert.ok(restaurants.some(r => r.id === page.data.current.id))
})

test('地标搜索网络失败或查无结果时，保留表单且可以改词再查', async t => {
  let searches = 0
  const { page, calls } = openPage(t, {
    request(options) {
      searches++
      if (searches === 1) return options.fail({ errMsg: 'request:fail timeout' })
      options.success(response({ landmarks: searches === 2 ? [] : landmarks }))
    }
  })
  switchToReal(page)
  await browseLandmarks(page)
  assert.equal(page.data.stage, 'landmarks')
  assert.ok(page.data.landmarkMessage)
  await page.searchLandmarks()
  assert.equal(page.data.stage, 'landmarks')
  assert.ok(page.data.landmarkMessage)
  assert.equal(page.data.candidates.length, 0)
  page.inputKeyword(field('广场'))
  await page.searchLandmarks()
  assert.equal(page.data.candidates.length, 2)
  assert.equal(calls.locations.length, 0)
})

test('真实模式直接打开微信地图，失败时可在原卡片重试', async t => {
  let attempts = 0
  const { page, calls } = openPage(t, {
    map(options) {
      if (++attempts === 1) return options.fail({ errMsg: 'openLocation:fail' })
      options.success({})
    }
  })
  switchToReal(page)
  await page.draw()
  const card = page.data.current
  await page.openMap()
  assert.equal(page.data.stage, 'card')
  assert.ok(page.data.mapError)
  await page.openMap()
  assert.equal(calls.maps.length, 2)
  checkMap(card, calls.maps[1])
  assert.equal(page.data.current.id, card.id)
  assert.equal(page.data.mapError, '')
})

test('从真实模式切回演示后，迟到的真实搜索结果不会覆盖演示卡片', async t => {
  let resume
  let signalRequest
  const started = new Promise(resolve => { signalRequest = resolve })
  const { page } = openPage(t, {
    request(options) {
      resume = () => options.success(response({ restaurants }))
      signalRequest()
    }
  })
  switchToReal(page)
  const pending = page.draw()
  await started
  page.switchMode(item({ mode: 'demo' }))
  await page.draw()
  const demoId = page.data.current.id
  resume()
  await pending
  assert.equal(page.data.mode, 'demo')
  assert.equal(page.data.stage, 'card')
  assert.equal(page.data.current.id, demoId)
})

test('首页 WXML 中抽店、换店、查看位置及故障恢复的事件均有实现', t => {
  const template = fs.readFileSync(templatePath, 'utf8')
  const { page } = openPage(t)
  const bindings = [...template.matchAll(/(?:bind|catch):?(?:tap|input|confirm)\s*=\s*["'](\w+)["']/g)].map(m => m[1])
  for (const handler of new Set(bindings)) assert.equal(typeof page[handler], 'function', handler)
  for (const required of ['draw', 'next', 'openMap', 'openWeChatMap', 'backToCard', 'retry', 'openLandmarks', 'searchLandmarks', 'chooseLandmark', 'anotherRound', 'switchMode', 'resumeRound', 'useCurrentLocation']) {
    assert.ok(bindings.includes(required), '页面应提供可操作的入口 ' + required)
  }
  for (const label of ['帮我抽一家', '换一家', '就吃这家', '输入附近地标', '直线距离']) assert.ok(template.includes(label), label)
})

test('真实 Page 经本地 HTTP 后端完成地标选择到打开地图，上游仅用腾讯格式样本', async t => {
  const { createServer } = require('../server')
  const boundaries = []
  const asPoi = point => ({
    id: point.id, title: point.name, address: point.address,
    location: { lat: point.latitude, lng: point.longitude }
  })
  const selected = landmarks[1]
  const nearbyMeals = restaurants.map(point => ({
    ...point, latitude: selected.latitude + point.distance / 111195, longitude: selected.longitude
  }))
  const mealPois = nearbyMeals.map(point => ({
    ...asPoi(point), category: '美食:中餐厅', category_code: 101000, _distance: point.distance
  }))
  const backend = createServer({
    key: 'test-only',
    fetchImpl: async url => {
      const boundary = url.searchParams.get('boundary')
      boundaries.push(boundary)
      const data = boundary.startsWith('region(') ? landmarks.map(asPoi) : mealPois
      return Response.json({ status: 0, count: data.length, data })
    }
  })
  await new Promise((resolve, reject) => backend.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => backend.close(resolve)))
  const { page } = openPage(t, {
    async request(options) {
      const url = new URL(options.url)
      url.port = backend.address().port
      url.hostname = '127.0.0.1'
      url.search = new URLSearchParams(options.data)
      try {
        const result = await fetch(url)
        options.success({ statusCode: result.status, data: await result.json() })
      } catch (error) {
        options.fail({ errMsg: error.message })
      }
    }
  })
  switchToReal(page)
  await browseLandmarks(page)
  assert.equal(page.data.candidates.length, 2)
  await page.chooseLandmark(item({ id: landmarks[1].id }))
  assert.equal(page.data.stage, 'card')
  const card = page.data.current
  const original = nearbyMeals.find(point => point.id === card.id)
  assert.ok(original)
  for (const field of ['name', 'address', 'category', 'distance', 'latitude', 'longitude']) {
    assert.equal(card[field], original[field], field)
  }
  await page.openMap()
  const seen = collectRound(page)
  assert.equal(seen.length, restaurants.length)
  assert.deepEqual(boundaries, ['region(上海,0)', 'nearby(31.19,121.4,800,0)'])
})

const newAreaMeals = restaurants.map(point => ({ ...point, id: 'new-' + point.id }))
const nearbyCoords = place => ({ latitude: place.latitude, longitude: place.longitude })

function snapshotCard(page) {
  const { current, cardIndex, total, sourceLabel } = page.data
  return { current, cardIndex, total, sourceLabel }
}

for (const result of ['空结果', '请求失败', '响应很慢']) {
  test('更换地标遇到' + result + '可立即恢复原卡并继续本轮', async t => {
    let deliver
    const { page, calls } = openPage(t, {
      request(options) {
        if (options.url.endsWith('/api/landmarks')) return options.success(response({ landmarks }))
        if (options.data.latitude === position.latitude) return options.success(response({ restaurants }))
        if (result === '空结果') return options.success(response({ restaurants: [] }))
        if (result === '请求失败') return options.fail({ errMsg: 'request:fail timeout' })
        deliver = () => options.success(response({ restaurants: newAreaMeals }))
      }
    })
    switchToReal(page)
    await page.draw()
    const firstId = page.data.current.id
    page.next()
    const original = snapshotCard(page)
    await browseLandmarks(page)
    const target = landmarks[1]
    const pending = page.chooseLandmark(item({ id: target.id }))
    if (result === '响应很慢') {
      await Promise.resolve() // 让 wx.request 进入待处理状态
      assert.equal(page.data.stage, 'loading')
    } else {
      await pending
      assert.equal(page.data.stage, result === '空结果' ? 'empty' : 'error')
    }
    if (result === '请求失败') {
      await page.retry()
      assert.equal(page.data.stage, 'error')
      assert.deepEqual(calls.requests.at(-1).data, nearbyCoords(target))
      assert.equal(calls.locations.length, 1)
    }
    assert.equal(page.data.canResumeRound, true, '应提供回到原轮的入口')
    const requestCount = calls.requests.length
    page.resumeRound()
    assert.equal(page.data.stage, 'card')
    assert.deepEqual(snapshotCard(page), original)
    if (deliver) {
      deliver()
      await pending
      assert.deepEqual(snapshotCard(page), original)
    }
    page.next()
    assert.equal(page.data.cardIndex, 3)
    assert.equal(new Set([firstId, original.current.id, page.data.current.id]).size, 3)
    assert.ok(restaurants.some(point => point.id === page.data.current.id))
    page.next()
    assert.equal(page.data.stage, 'end')
    assert.equal(calls.requests.length, requestCount)
    await page.anotherRound()
    assert.deepEqual(calls.requests.at(-1).data, position, '再来一轮应沿用恢复的中心')
  })
}

for (const followup of ['返回原卡', '手输地标']) {
  test('地标页主动定位被拒后可以' + followup, async t => {
    const { page, calls } = openPage(t, {
      locate: options => options.fail({ errMsg: 'getLocation:fail auth deny' })
    })
    switchToReal(page)
    await browseLandmarks(page)
    await page.chooseLandmark(item({ id: landmarks[0].id }))
    page.next()
    const original = snapshotCard(page)
    page.openLandmarks()
    assert.equal(calls.locations.length, 0)
    const requestCount = calls.requests.length
    await page.useCurrentLocation()
    assert.equal(calls.locations.length, 1)
    assert.equal(page.data.locationFailed, true)
    assert.equal(page.data.canResumeRound, true)
    assert.equal(calls.requests.length, requestCount)
    if (followup === '返回原卡') {
      page.resumeRound()
      assert.equal(page.data.stage, 'card')
      assert.deepEqual(snapshotCard(page), original)
      assert.equal(calls.requests.length, requestCount)
    } else {
      await browseLandmarks(page)
      await page.chooseLandmark(item({ id: landmarks[1].id }))
      assert.equal(page.data.stage, 'card')
      assert.deepEqual(calls.requests.at(-1).data, nearbyCoords(landmarks[1]))
      assert.equal(calls.locations.length, 1)
    }
  })
}

test('成功切换区域后，恢复只回到新一轮；切换模式会清除恢复入口', async t => {
  const { page, calls } = openPage(t, {
    request(options) {
      if (options.url.endsWith('/api/landmarks')) return options.success(response({ landmarks }))
      if (options.data.latitude === landmarks[1].latitude) return options.success(response({ restaurants: [] }))
      const meals = options.data.latitude === position.latitude ? restaurants : newAreaMeals
      options.success(response({ restaurants: meals }))
    }
  })
  switchToReal(page)
  await page.draw()
  await browseLandmarks(page)
  await page.chooseLandmark(item({ id: landmarks[0].id }))
  assert.equal(page.data.stage, 'card')
  assert.ok(newAreaMeals.some(point => point.id === page.data.current.id))
  page.next()
  const latest = snapshotCard(page)
  const beforeReturning = calls.requests.length
  page.openLandmarks()
  page.closeLandmarks()
  assert.equal(page.data.stage, 'card')
  assert.deepEqual(snapshotCard(page), latest)
  assert.equal(calls.requests.length, beforeReturning)
  await browseLandmarks(page)
  await page.chooseLandmark(item({ id: landmarks[1].id }))
  assert.equal(page.data.stage, 'empty')
  assert.equal(page.data.canResumeRound, true)
  const requestCount = calls.requests.length
  page.switchMode(item({ mode: 'demo' }))
  assert.equal(page.data.stage, 'home')
  assert.equal(page.data.canResumeRound, false)
  page.resumeRound()
  assert.equal(page.data.stage, 'home')
  assert.equal(page.data.current, null)
  assert.equal(calls.requests.length, requestCount)
})

test('从已有地标改用当前位置，点一次即按设备坐标开启新一轮', async t => {
  const { page, calls } = openPage(t)
  switchToReal(page)
  await browseLandmarks(page)
  await page.chooseLandmark(item({ id: landmarks[1].id }))
  page.openLandmarks()
  assert.equal(calls.locations.length, 0)
  const before = calls.requests.length
  await Promise.all([page.useCurrentLocation(), page.useCurrentLocation()])
  assert.equal(calls.locations.length, 1)
  assert.equal(page.data.stage, 'card')
  assert.equal(page.data.cardIndex, 1)
  assert.equal(calls.requests.length, before + 1)
  assert.deepEqual(calls.requests.at(-1).data, position)
})

test('地图接口缺失或同步抛错时保留真实卡片，可重试；过期回调不会误解锁', async t => {
  const { page } = openPage(t)
  switchToReal(page)
  await page.draw()
  const place = page.data.current
  delete global.wx.openLocation
  page.openMap()
  assert.equal(page.data.stage, 'card')
  assert.deepEqual(page.data.current, place)
  assert.match(page.data.mapError, /未提供打开地图/)

  let obsolete
  global.wx.openLocation = options => { obsolete = options; throw new Error('bridge unavailable') }
  page.openMap()
  assert.ok(obsolete)
  assert.ok(page.data.mapError)
  assert.equal(page.data.current.address, place.address)

  const calls = []
  global.wx.openLocation = options => calls.push(options)
  page.openMap()
  checkMap(place, calls[0])
  obsolete.fail({ errMsg: 'openLocation:fail obsolete' })
  assert.equal(page.data.mapError, '')
  page.openMap()
  assert.equal(calls.length, 1, '上一尝试的回调不能解除当前调用的防重锁')
  calls[0].fail({ errMsg: 'openLocation:fail cancel' })
  assert.equal(page.data.mapError, '')
  page.openMap()
  assert.equal(calls.length, 2)
  page.next()
  calls[1].fail({ errMsg: 'openLocation:fail late' })
  assert.notEqual(page.data.current.id, place.id)
  assert.equal(page.data.mapError, '')
})

test('演示位置图遇到同步桥接错误后仍可返回原卡片', async t => {
  const { page } = openPage(t)
  await page.draw()
  const place = page.data.current
  page.openMap()
  global.wx.openLocation = () => { throw Error('bridge unavailable') }
  page.openWeChatMap()
  assert.ok(page.data.mapError)
  assert.equal(page.data.stage, 'demoMap')
  page.backToCard()
  assert.deepEqual(page.data.current, place)
  assert.equal(page.data.stage, 'card')
  assert.equal(page.data.mapError, '')
})

for (const outcome of ['card', 'empty', 'error']) {
  test('首次选同名地标后进入 ' + outcome + '，返回可直接改选另一处', async t => {
    const { page, calls } = openPage(t, { request(options) {
      if (options.url.endsWith('/api/landmarks')) return options.success(response({ landmarks }))
      if (options.data.latitude === landmarks[0].latitude) {
        if (outcome === 'empty') return options.success(response({ restaurants: [] }))
        if (outcome === 'error') return options.fail({ errMsg: 'request:fail timeout' })
      }
      options.success(response({ restaurants }))
    } })
    switchToReal(page)
    await browseLandmarks(page)
    await page.chooseLandmark(item({ id: landmarks[0].id }))
    assert.equal(page.data.stage, outcome)
    page.openLandmarks()
    assert.deepEqual(page.data.candidates, landmarks)
    assert.equal(calls.requests.length, 2, '返回不自动查询')
    await page.chooseLandmark(item({ id: landmarks[1].id }))
    assert.equal(page.data.stage, 'card')
    assert.equal(page.data.sourceLandmark.address, landmarks[1].address)
    assert.equal(calls.requests.length, 3)
    assert.ok(calls.requests[2].url.endsWith('/api/nearby'))
    assert.deepEqual(calls.requests[2].data, nearbyCoords(landmarks[1]))
    assert.equal(calls.locations.length, 0)
  })
}

test('仅为同名同址候选补充坐标，改选时保留原地址并查询对应位置', async t => {
  const shared = { name: '会展中心', address: '会展路1号', longitude: 121.47 }
  const places = [
    { ...shared, id: 'south', latitude: 31.23 },
    { ...shared, id: 'north', latitude: 31.236 },
    { ...shared, id: 'annex', latitude: 31.235, address: '会展路2号' },
    { ...shared, id: 'library', latitude: 31.232, name: '图书馆' }
  ]
  const { page, calls } = openPage(t, { request(options) {
    options.success(response(options.url.endsWith('/api/landmarks') ? { landmarks: places } : { restaurants }))
  } })
  switchToReal(page)
  page.openLandmarks()
  page.inputCity(field('上海'))
  page.inputKeyword(field('会展'))
  await page.searchLandmarks()
  assert.deepEqual(page.data.candidates.filter(place => place.ambiguousAddress).map(place => place.id), ['south', 'north'])
  let saved
  global.wx.setStorageSync = (_, value) => { saved = value }

  for (const place of places.slice(0, 2)) {
    await page.chooseLandmark(item({ id: place.id }))
    assert.equal(page.data.stage, 'card')
    assert.equal(page.data.sourceLandmark.address, shared.address)
    assert.equal(page.data.sourceLandmark.ambiguousAddress, true)
    assert.deepEqual(nearbyCoords(page.data.sourceLandmark), nearbyCoords(place))
    assert.deepEqual(calls.requests.at(-1).data, nearbyCoords(place))
    page.saveLandmark()
    assert.equal(saved.id, place.id)
    assert.equal(saved.ambiguousAddress, undefined)
    page.openLandmarks()
  }
  await page.chooseLandmark(item({ id: 'annex' }))
  assert.equal(page.data.sourceLandmark.ambiguousAddress, undefined)
  assert.equal(calls.requests.filter(req => req.url.endsWith('/api/landmarks')).length, 1)
  assert.equal(calls.requests.length, 4)
  assert.equal(calls.locations.length, 0)

  const template = fs.readFileSync(templatePath, 'utf8')
  assert.match(template, /wx:if="{{item\.ambiguousAddress}}"[^>]*>纬度 {{item\.latitude}} · 经度 {{item\.longitude}}/)
  assert.match(template, /wx:if="{{place\.ambiguousAddress}}"[^>]*>纬度 {{place\.latitude}} · 经度 {{place\.longitude}}/)
})

test('主动刷新地标期间修改关键词，较晚的旧结果不能替换新的候选', async t => {
  let respond, searches = 0
  const replacement = [{ ...landmarks[0], id: 'library', name: '图书馆' }]
  const { page } = openPage(t, { request(options) {
    searches++
    if (searches === 2) { respond = () => options.success(response({ landmarks })); return }
    options.success(response({ landmarks: searches === 1 ? landmarks : replacement }))
  } })
  switchToReal(page)
  await browseLandmarks(page)
  const stale = page.searchLandmarks()
  await Promise.resolve()
  page.inputKeyword(field('图书馆'))
  assert.deepEqual(page.data.candidates, [])
  await page.searchLandmarks()
  respond()
  await stale
  assert.deepEqual(page.data.candidates, replacement)
  page.inputCity(field('苏州'))
  assert.deepEqual(page.data.candidates, [])
  page.closeLandmarks()
  page.openLandmarks()
  assert.deepEqual(page.data.candidates, [])
  assert.equal(searches, 3)
})

test('定位精度说明跟随当前搜索中心：空结果和恢复原轮使用各自的精度', async t => {
  let empty = false
  const { page, calls } = openPage(t, {
    locate: options => options.success({ ...position, horizontalAccuracy: 1250 }),
    request(options) {
      options.success(response(options.url.endsWith('/api/landmarks')
        ? { landmarks: landmarks.map(place => ({ ...place, horizontalAccuracy: 2000 })) }
        : { restaurants: empty ? [] : restaurants }))
    }
  })
  switchToReal(page)
  await page.draw()
  const note = page.data.accuracyNote
  assert.match(note, /水平定位精度约 1250 米/)
  page.next()
  await browseLandmarks(page)
  empty = true
  await page.chooseLandmark(item({ id: landmarks[0].id }))
  assert.equal(page.data.stage, 'empty')
  assert.equal(page.data.accuracyNote, '')
  page.resumeRound()
  assert.equal(page.data.stage, 'card')
  assert.equal(page.data.cardIndex, 2)
  assert.equal(page.data.accuracyNote, note)
  empty = false
  page.openLandmarks()
  await page.chooseLandmark(item({ id: landmarks[1].id }))
  assert.equal(page.data.accuracyNote, '')
  page.openLandmarks()
  empty = true
  await page.useCurrentLocation()
  assert.equal(page.data.stage, 'empty')
  assert.equal(page.data.accuracyNote, note)
  page.resumeRound()
  assert.equal(page.data.sourceLandmark.id, landmarks[1].id)
  assert.equal(page.data.accuracyNote, '')
  page.switchMode(item({ mode: 'demo' }))
  await page.draw()
  assert.equal(page.data.accuracyNote, '')
  assert.equal(calls.locations.length, 2)
})

test('同一查询刷新失败，保留可选地标和失败原因，选中后继续抽店', async t => {
  let searches = 0
  const { page, calls } = openPage(t, { request(options) {
    if (options.url.endsWith('/api/nearby')) return options.success(response({ restaurants }))
    if (++searches === 1) return options.success(response({ landmarks }))
    options.success({ statusCode: 503, data: { error: { message: '地标检索暂不可用。' } } })
  } })
  switchToReal(page)
  await browseLandmarks(page)
  const original = page.data.candidates
  await page.searchLandmarks()
  assert.deepEqual(page.data.candidates, original)
  assert.equal(page.data.searching, false)
  assert.equal(page.data.landmarkRequestFailed, true)
  assert.match(page.data.landmarkMessage, /仍可选择/)
  assert.match(page.data.landmarkMessage, /地标检索暂不可用/)
  await page.chooseLandmark(item({ id: landmarks[1].id }))
  assert.equal(page.data.stage, 'card')
  assert.deepEqual(calls.requests.map(options => new URL(options.url).pathname), ['/api/landmarks', '/api/landmarks', '/api/nearby'])
  assert.deepEqual(calls.requests[2].data, nearbyCoords(landmarks[1]))
})

for (const lateFailure of [false, true]) {
  test('刷新中选择原地标，迟到的' + (lateFailure ? '错误' : '结果') + '不影响这轮抽店', async t => {
    let searches = 0, finishRefresh
    const { page, calls } = openPage(t, { request(options) {
      if (options.url.endsWith('/api/nearby')) return options.success(response({ restaurants }))
      if (++searches === 1) return options.success(response({ landmarks }))
      finishRefresh = () => lateFailure
        ? options.fail({ errMsg: 'request:fail timeout' })
        : options.success(response({ landmarks: [] }))
    } })
    switchToReal(page)
    await browseLandmarks(page)
    const original = page.data.candidates
    const pending = page.searchLandmarks()
    assert.equal(page.data.searching, true)
    assert.deepEqual(page.data.candidates, original)
    const draw = page.chooseLandmark(item({ id: landmarks[0].id }))
    assert.equal(page.data.stage, 'loading')
    assert.equal(page.data.searching, false)
    await draw
    const first = page.data.current
    finishRefresh()
    await pending
    assert.equal(page.data.stage, 'card')
    assert.equal(page.data.current, first)
    assert.deepEqual(page.data.candidates, original)
    assert.equal(page.data.landmarkRequestFailed, false)
    assert.equal(page.data.landmarkMessage, '')
    assert.equal(calls.requests.length, 3)
  })
}

test('同一查询成功刷新为空后移除旧候选，不能再点旧地标抽店', async t => {
  let searches = 0
  const { page, calls } = openPage(t, { request(options) {
    options.success(response({ landmarks: ++searches === 1 ? landmarks : [] }))
  } })
  switchToReal(page)
  await browseLandmarks(page)
  await page.searchLandmarks()
  assert.equal(page.data.searching, false)
  assert.equal(page.data.landmarkRequestFailed, false)
  assert.deepEqual(page.data.candidates, [])
  assert.match(page.data.landmarkMessage, /没找到/)
  await page.chooseLandmark(item({ id: landmarks[0].id }))
  assert.equal(page.data.stage, 'landmarks')
  assert.equal(calls.requests.length, 2)
})
